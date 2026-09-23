import "dotenv/config";
import "reflect-metadata";

import { readFile } from "node:fs/promises";
import path from "node:path";

import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { auth } from "../auth/auth.config";
import {
  bootstrapConfidenceIntervals,
  type Comparison,
  rank,
} from "../judging/pairwise/bradley-terry";
import { generateInviteCode } from "../teams/invite-code";
import { db, pool } from "./client";
import {
  criterionScores,
  eventRoles,
  events,
  judgeAssignments,
  judgeTrackScopes,
  normalizedResults,
  pairwiseComparisons,
  pairwiseRankings,
  prizes,
  rubricCriteria,
  rubrics,
  scores as scoresTable,
  submissions,
  teamMembers,
  teams,
  tracks,
  user,
} from "./schema";

// Real photos served as static files under apps/web/public/, not an
// external image CDN, so rendering a banner needs no network call and
// doesn't contradict this project's own no-external-service promise
// (ARCHITECTURE.md §1/NFR-OPS-01). Origin-relative paths resolve against
// whatever origin `web` is served from, so this works unmodified in dev,
// Docker, or any other deployment.
const BANNER = (slug: string) => `/banners/${slug}.jpg`;
const THUMBNAIL = (slug: string) => `/thumbnails/${slug}.jpg`;

// Deliberately simple, not the min-length default — satisfies Better
// Auth's own minPasswordLength (10) while staying easy to type by hand.
const PASSWORD = "helloworld";
const ACCOUNTS_PER_ROLE = 10;

type Role = "participant" | "judge" | "organizer" | "admin";
const ROLES: Role[] = ["participant", "judge", "organizer", "admin"];
type UserRow = typeof user.$inferSelect;

async function wipeAllData(): Promise<void> {
  // The runtime role (DATABASE_URL) has UPDATE/DELETE revoked on
  // audit_log_entries by design (ADR-009: tamper-evident, can't be erased
  // by the app layer) and was never granted TRUNCATE on anything. A full
  // reset is an administrative operation, not something the running app
  // does to itself, so — like migrate.ts — it uses the schema-owning role.
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  const adminPool = new Pool({ connectionString: url });
  const adminDb = drizzle(adminPool);
  try {
    // Every table this instance owns, found dynamically rather than
    // hand-listed, so a future schema addition can't silently escape the
    // wipe. Scoped to the `public` schema — drizzle's own migration
    // bookkeeping lives in a separate `drizzle` schema and is untouched.
    const rows = await adminDb.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`,
    );
    const tables = rows.rows.map((r) => `"${r.table_name}"`).join(", ");
    if (!tables) {
      return;
    }
    await adminDb.execute(sql.raw(`truncate table ${tables} restart identity cascade`));
  } finally {
    await adminPool.end();
  }
}

async function createUser(
  email: string,
  name: string,
  extra?: { isAdmin?: boolean; canOrganizeEvents?: boolean },
) {
  await auth.api.signUpEmail({ body: { email, password: PASSWORD, name } });
  const [created] = await db.select().from(user).where(eq(user.email, email));

  if (extra?.isAdmin) {
    await db.update(user).set({ isAdmin: true }).where(eq(user.id, created.id));
  }
  if (extra?.canOrganizeEvents) {
    await db.update(user).set({ canOrganizeEvents: true }).where(eq(user.id, created.id));
  }
  return created;
}

// Title-cases a role for the display name, e.g. "participant" -> "Participant".
function titleCase(role: string): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
function daysAgo(n: number): Date {
  return new Date(Date.now() - n * DAY);
}
function daysFromNow(n: number): Date {
  return new Date(Date.now() + n * DAY);
}
function hoursAgo(n: number): Date {
  return new Date(Date.now() - n * HOUR);
}

// ---------------------------------------------------------------------------
// Event-content helpers — all direct Drizzle inserts, not HTTP calls to the
// API. seed.ts runs before the Nest app starts listening (see the Dockerfile
// CMD), so there's no server to call yet; this also sidesteps the API's own
// phase gating (e.g. "registration has closed"), which would otherwise fight
// building an event whose dates are deliberately already in the past.
// ---------------------------------------------------------------------------

async function createTrack(eventId: string, name: string, description: string, sortOrder: number) {
  const [track] = await db
    .insert(tracks)
    .values({ eventId, name, description, sortOrder })
    .returning();
  return track;
}

async function createRubric(
  eventId: string,
  name: string,
  scaleMin: number,
  scaleMax: number,
  criteria: { name: string; description: string; weight: number }[],
) {
  const [rubric] = await db
    .insert(rubrics)
    .values({ eventId, trackId: null, name, scaleMin, scaleMax })
    .returning();
  const criteriaRows = await db
    .insert(rubricCriteria)
    .values(
      criteria.map((c, i) => ({
        rubricId: rubric.id,
        name: c.name,
        description: c.description,
        weight: c.weight.toString(),
        sortOrder: i,
      })),
    )
    .returning();
  return { ...rubric, criteria: criteriaRows };
}

interface SubmissionContent {
  name: string;
  tagline: string;
  description: string;
  techTags: string[];
  // Optional (the first four events always set it): omitting it leaves
  // thumbnailUrl null, exercising ThumbnailOrInitials' own no-image
  // fallback instead of a real photo -- a real code path the original
  // four events never demonstrate, since every one of them has an image.
  imageSeed?: string;
  repoSeed: string;
}

async function createTeamWithSubmission(
  eventId: string,
  trackId: string,
  teamName: string,
  owner: UserRow,
  member: UserRow,
  content: SubmissionContent,
  submittedAt: Date | null,
) {
  const [team] = await db
    .insert(teams)
    .values({ eventId, name: teamName, ownerUserId: owner.id, inviteCode: generateInviteCode() })
    .returning();
  await db.insert(teamMembers).values([
    { teamId: team.id, userId: owner.id },
    { teamId: team.id, userId: member.id },
  ]);

  const [submission] = await db
    .insert(submissions)
    .values({
      teamId: team.id,
      trackId,
      name: content.name,
      tagline: content.tagline,
      description: content.description,
      thumbnailUrl: content.imageSeed ? THUMBNAIL(content.imageSeed) : null,
      techTags: content.techTags,
      repoUrl: `https://github.com/example/${content.repoSeed}`,
      liveUrl: `https://${content.repoSeed}.example.com`,
      status: submittedAt ? "submitted" : "draft",
      submittedAt,
      updatedAt: submittedAt ?? new Date(),
    })
    .returning();
  return submission;
}

async function addJudge(eventId: string, judgeUser: UserRow, trackIds: string[]) {
  const [role] = await db
    .insert(eventRoles)
    .values({ eventId, userId: judgeUser.id, role: "judge" })
    .returning();
  await db
    .insert(judgeTrackScopes)
    .values(trackIds.map((trackId) => ({ eventRoleId: role.id, trackId })));
  return role;
}

type RubricWithCriteria = Awaited<ReturnType<typeof createRubric>>;

async function assignAndScore(
  eventId: string,
  submission: { id: string },
  rubric: RubricWithCriteria,
  judgeUser: UserRow,
  organizer: UserRow,
  criterionValues: number[] | null,
  // Only ever set by loadDogfoodFixtures, to pin the one assignment
  // .dogfood.toml's [routes] points run.py at to a fixed id — every other
  // caller omits this and gets the normal random one.
  opts?: { id?: string },
) {
  const [assignment] = await db
    .insert(judgeAssignments)
    .values({
      ...(opts?.id ? { id: opts.id } : {}),
      eventId,
      judgeUserId: judgeUser.id,
      submissionId: submission.id,
      status: criterionValues ? "completed" : "assigned",
      assignedByUserId: organizer.id,
    })
    .returning();

  if (!criterionValues) {
    return assignment;
  }

  const rawWeighted = rubric.criteria.reduce(
    (sum, c, i) => sum + criterionValues[i] * Number(c.weight),
    0,
  );
  const [score] = await db
    .insert(scoresTable)
    .values({
      judgeAssignmentId: assignment.id,
      rubricId: rubric.id,
      status: "submitted",
      rawWeightedScore: rawWeighted.toFixed(3),
      submittedAt: new Date(),
    })
    .returning();
  await db.insert(criterionScores).values(
    rubric.criteria.map((c, i) => ({
      scoreId: score.id,
      rubricCriterionId: c.id,
      value: criterionValues[i].toString(),
    })),
  );
  return assignment;
}

/** Mirrors NormalizationService.recompute()'s per-judge z-score algorithm
 * exactly (see judging/normalization.service.ts) — seed data should rank
 * the same way the real computation would, not just look plausible. */
async function computeNormalization(rubricId: string) {
  const submitted = await db
    .select({
      rawWeightedScore: scoresTable.rawWeightedScore,
      submissionId: judgeAssignments.submissionId,
      judgeUserId: judgeAssignments.judgeUserId,
    })
    .from(scoresTable)
    .innerJoin(judgeAssignments, eq(judgeAssignments.id, scoresTable.judgeAssignmentId))
    .where(and(eq(scoresTable.rubricId, rubricId), eq(scoresTable.status, "submitted")));
  if (submitted.length === 0) {
    return;
  }

  const byJudge = new Map<string, number[]>();
  for (const row of submitted) {
    const arr = byJudge.get(row.judgeUserId) ?? [];
    arr.push(Number(row.rawWeightedScore));
    byJudge.set(row.judgeUserId, arr);
  }
  const judgeStats = new Map<string, { mean: number; stddev: number }>();
  for (const [judgeId, values] of byJudge) {
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
    judgeStats.set(judgeId, { mean, stddev: Math.sqrt(variance) });
  }
  const bySubmission = new Map<string, { raw: number[]; normalized: number[] }>();
  for (const row of submitted) {
    const raw = Number(row.rawWeightedScore);
    const stats = judgeStats.get(row.judgeUserId)!;
    const normalized = stats.stddev === 0 ? 0 : (raw - stats.mean) / stats.stddev;
    const entry = bySubmission.get(row.submissionId) ?? { raw: [], normalized: [] };
    entry.raw.push(raw);
    entry.normalized.push(normalized);
    bySubmission.set(row.submissionId, entry);
  }
  const aggregated = [...bySubmission.entries()]
    .map(([submissionId, { raw, normalized }]) => ({
      submissionId,
      rawMean: raw.reduce((a, b) => a + b, 0) / raw.length,
      normalizedMean: normalized.reduce((a, b) => a + b, 0) / normalized.length,
    }))
    .sort((a, b) => b.normalizedMean - a.normalizedMean);

  for (let i = 0; i < aggregated.length; i++) {
    const a = aggregated[i];
    await db.insert(normalizedResults).values({
      submissionId: a.submissionId,
      rubricId,
      method: "z_score",
      rawMean: a.rawMean.toString(),
      normalizedMean: a.normalizedMean.toString(),
      rank: i + 1,
    });
  }
}

// Unlike computeNormalization above (which deliberately re-derives
// NormalizationService's z-score by hand so seed data proves out the same
// math a fresh reader would check), this calls the *actual* Bradley-Terry
// implementation (judging/pairwise/bradley-terry.ts) directly rather than
// re-deriving MM iteration in a seed script — that's real numerical code,
// not simple arithmetic, and duplicating it here would be a second place
// for the algorithm to silently drift from the one judges' comparisons
// actually run through.
async function seedPairwiseTrack(
  eventId: string,
  trackId: string,
  submissionIds: string[],
  judgeComparisons: { judgeUserId: string; a: string; b: string; winner: "a" | "b" | "tie" }[],
) {
  for (const c of judgeComparisons) {
    await db.insert(pairwiseComparisons).values({
      eventId,
      trackId,
      judgeUserId: c.judgeUserId,
      submissionAId: c.a,
      submissionBId: c.b,
      winner: c.winner,
    });
  }

  const comparisons: Comparison[] = judgeComparisons.map((c) => ({
    a: c.a,
    b: c.b,
    winner: c.winner,
  }));
  const ranked = rank(submissionIds, comparisons, 150);
  const ci = bootstrapConfidenceIntervals(submissionIds, comparisons, {
    iterations: 80,
    samples: 80,
  });

  for (const r of ranked) {
    const bounds = ci.get(r.item) ?? { low: r.strength, high: r.strength };
    await db.insert(pairwiseRankings).values({
      eventId,
      trackId,
      submissionId: r.item,
      btStrength: r.strength.toFixed(6),
      rank: r.rank,
      ciLow: bounds.low.toFixed(6),
      ciHigh: bounds.high.toFixed(6),
    });
  }
}

// ---------------------------------------------------------------------------
// DOGFOOD 2026's own fixtures.json (DOGFOOD-SPEC.md's File 2), loaded
// verbatim rather than folded into this project's own invented demo data
// above. Those six events predate this file being available to the project
// at all (see .dogfood.toml's own former note, and the git history around
// it): every organizer's portal is meant to hold the *same* forty-odd
// projects, so a reviewer comparing two portals is comparing the software,
// not the seed data. This block is the reconciliation once the organizers'
// actual fixture file showed up; it's additive, not a replacement for the
// six events above, which stay as this project's own richer demonstration
// data (every lifecycle mode, every scoring mode, every phase — see
// SEED-DATA.md).
// ---------------------------------------------------------------------------

interface FixtureFile {
  event: { id: string; name: string; submissions_close: string };
  tracks: { id: string; name: string }[];
  judges: { id: string; name: string; email: string; tracks: string[] }[];
  teams: { id: string; name: string; members: string[] }[];
  projects: {
    id: string;
    team: string;
    track: string;
    title: string;
    summary: string;
    repo_url: string;
    submitted_at: string;
  }[];
  scores: {
    judge: string;
    project: string;
    criteria: { functionality: number; quality: number; innovation: number };
    comment: string;
  }[];
}

const FIXTURE_EVENT_SLUG = "sample-hack-2026";

// Pinned, not left to Postgres's defaultRandom(): DOGFOOD-SPEC.md's own
// design only ever has the *auth* headers change per boot ("make your seed
// script print these... when the portal boots") — nothing suggests
// .dogfood.toml's [routes] should need re-copying too. A random uuid here
// would silently break that: this exact function proved it live (two
// consecutive fresh `docker compose up` runs produced two different event
// ids), which would leave a stranger's fresh clone pointed at routes that
// 404 until they noticed and fixed .dogfood.toml by hand. Fixed ids make
// [routes] genuinely a "write once" ten lines, matching FIG.01's framing;
// only [auth] ever needs refreshing from what boot just printed, which is
// unavoidable with real session auth and is the one thing DOGFOOD-SPEC.md
// actually describes as a per-boot step.
const FIXTURE_EVENT_ID = "d06f00d0-0000-4000-8000-000000000000";
const FIXTURE_JUDGE_A_ASSIGNMENT_ID = "d06f00d0-0000-4000-8000-00000000a001";

/** "priya1@example.org" -> "Priya" — fixtures.json gives team rosters as
 * bare emails, never names, so a display name has to be derived from the
 * local part for the one member (the first) who becomes a real account
 * here. The rest of each team's roster (member1_1@example.org, ...) is
 * deliberately not seeded as its own logged-in account: nothing this
 * project checks (T1/T2, or anything else in REQUIREMENTS.md) depends on
 * a team's *other* members existing as accounts, only its submission and
 * its owner's membership do, so creating ~90 more throwaway accounts for
 * no behavioral difference isn't worth the seed time. */
function nameFromEmail(email: string): string {
  const local = email.split("@")[0].replace(/[0-9_].*$/, "");
  return local.charAt(0).toUpperCase() + local.slice(1);
}

/** Real, freshly-signed Better Auth session cookies for the four accounts
 * run.py needs (DOGFOOD-SPEC.md File 1/3) — minted the same way a browser
 * sign-in would (auth.api.signInEmail), not a hand-rolled bypass token.
 * Tried the shortcut first, live: inserting a session row directly with a
 * plain, unsigned token value and probing GET /users/me with it got a
 * clean 401 — Better Auth signs its session cookies (token + HMAC
 * signature, verified in cookies/index.mjs), so a raw DB-inserted token
 * without that signature is rejected before it ever reaches a route
 * handler. Real sign-in is the only path that produces a cookie the
 * backend actually accepts, which also means the value below rotates on
 * every fresh reseed — .dogfood.toml's [auth] comment says so, and this is
 * exactly the "copy what just got printed" step DOGFOOD-SPEC.md's own
 * story walks through, not a shortcut around it. */
async function printLoginCookie(label: string, email: string): Promise<void> {
  const { headers } = await auth.api.signInEmail({
    body: { email, password: PASSWORD },
    returnHeaders: true,
  });
  const setCookie = headers.getSetCookie()[0] ?? "";
  const cookiePair = setCookie.split(";")[0];
  // eslint-disable-next-line no-console
  console.log(`  ${label.padEnd(12)} Cookie: ${cookiePair}`);
}

async function loadDogfoodFixtures(): Promise<void> {
  const fixturePath = path.resolve(__dirname, "../../../../fixtures.json");
  let raw: string;
  try {
    raw = await readFile(fixturePath, "utf-8");
  } catch {
    // eslint-disable-next-line no-console
    console.log(
      `  fixtures.json not found at ${fixturePath} — skipping the DOGFOOD 2026 fixture load. ` +
        "The rest of the seed data above is unaffected.",
    );
    return;
  }
  const fixture = JSON.parse(raw) as FixtureFile;

  // eslint-disable-next-line no-console
  console.log("Loading fixtures.json (DOGFOOD 2026's own shared fixture data)...");

  const organizer = await createUser("dogfood-organizer@hackpulse.local", "Dogfood Organizer", {
    canOrganizeEvents: true,
  });

  const [event] = await db
    .insert(events)
    .values({
      id: FIXTURE_EVENT_ID,
      slug: FIXTURE_EVENT_SLUG,
      name: fixture.event.name,
      description:
        "Loaded verbatim from DOGFOOD-SPEC.md's fixtures.json, not this project's own invented " +
        "demo data — every team's portal holds the same projects, so comparing two portals " +
        "compares the software, not the seed data.",
      ownerUserId: organizer.id,
      timezone: "UTC",
      registrationOpenAt: new Date("2026-01-15T00:00:00Z"),
      registrationCloseAt: new Date("2026-02-15T00:00:00Z"),
      submissionOpenAt: new Date("2026-02-15T00:00:00Z"),
      // The one date that has to be the fixture's own value, not a
      // computed one: run.py's "closed event refuses submissions" check
      // (DOGFOOD-SPEC.md, File 3/T1) specifically relies on this already
      // being in the past — "seed with the fixture's close date rather
      // than one of your own and this passes on the first try."
      submissionCloseAt: new Date(fixture.event.submissions_close),
      judgingOpenAt: new Date("2026-03-02T00:00:00Z"),
      judgingCloseAt: daysFromNow(60),
      status: "judging",
      galleryVisibility: "open",
      votingMode: "disabled",
      votingAccess: "authenticated",
      scoringMode: "rubric",
      maxTeamSize: 4,
    })
    .returning();
  await db
    .insert(eventRoles)
    .values({ eventId: event.id, userId: organizer.id, role: "organizer" });

  const trackIdMap = new Map<string, string>();
  for (const [i, t] of fixture.tracks.entries()) {
    const row = await createTrack(event.id, t.name, "", i);
    trackIdMap.set(t.id, row.id);
  }

  const rubric = await createRubric(event.id, "Fixture Rubric", 1, 5, [
    { name: "Functionality", description: "", weight: 0.34 },
    { name: "Quality", description: "", weight: 0.33 },
    { name: "Innovation", description: "", weight: 0.33 },
  ]);
  const criterionIdByName = new Map(rubric.criteria.map((c) => [c.name.toLowerCase(), c.id]));

  const teamIdMap = new Map<string, string>();
  for (const t of fixture.teams) {
    const ownerEmail = t.members[0];
    const owner = await createUser(ownerEmail, nameFromEmail(ownerEmail));
    const [team] = await db
      .insert(teams)
      .values({
        eventId: event.id,
        name: t.name,
        ownerUserId: owner.id,
        inviteCode: generateInviteCode(),
      })
      .returning();
    await db.insert(teamMembers).values({ teamId: team.id, userId: owner.id });
    teamIdMap.set(t.id, team.id);
  }

  // prj_07 / prj_41: fixtures.json's deliberate duplicate-submission case
  // (same team, same track, same title — DOGFOOD-SPEC.md File 2). HackPulse
  // structurally can't hold both: unique(team_id, track_id) on
  // `submissions` (FR-TEAM-03, "a team has exactly one submission per
  // track it enters") means a team only ever has one row here in the first
  // place, so this exact awkward case is prevented a level earlier than
  // FR-ABUSE-02's content-similarity detector, which is built for two
  // *different* teams submitting suspiciously similar projects, not one
  // team submitting the same thing twice. Attempted anyway and the unique
  // violation caught here (not pre-filtered), so this stays true even
  // against a future fixtures.json this comment doesn't anticipate.
  const submissionIdMap = new Map<string, string>();
  for (const p of fixture.projects) {
    const teamId = teamIdMap.get(p.team);
    const trackId = trackIdMap.get(p.track);
    if (!teamId || !trackId) {
      continue;
    }
    try {
      const [submission] = await db
        .insert(submissions)
        .values({
          teamId,
          trackId,
          name: p.title,
          tagline: p.summary,
          description: p.summary,
          repoUrl: p.repo_url,
          status: "submitted",
          submittedAt: new Date(p.submitted_at),
          updatedAt: new Date(p.submitted_at),
        })
        .returning();
      submissionIdMap.set(p.id, submission.id);
    } catch (err) {
      const pgCode =
        (err as { cause?: { code?: string }; code?: string }).cause?.code ??
        (err as { code?: string }).code;
      if (pgCode === "23505") {
        // eslint-disable-next-line no-console
        console.log(
          `  ${p.id} ("${p.title}") duplicates its team's existing submission in the same ` +
            "track — HackPulse's schema prevents that structurally (FR-TEAM-03), see the " +
            "comment above this loop. Skipped, not stored twice.",
        );
        continue;
      }
      throw err;
    }
  }

  // Judges are scoped to the union of tracks they actually scored in this
  // fixture, not fixtures.json's own judges[].tracks field: a judge whose
  // fixture profile lists a track they never actually scored anything in
  // here would otherwise end up "scoped" to a track with no real
  // assignment behind it, inconsistent with the assignments/scores this
  // function is about to create.
  const scoresByJudge = new Map<string, FixtureFile["scores"]>();
  for (const s of fixture.scores) {
    const arr = scoresByJudge.get(s.judge) ?? [];
    arr.push(s);
    scoresByJudge.set(s.judge, arr);
  }

  const judgeIdMap = new Map<string, string>();
  for (const j of fixture.judges) {
    const theirScores = scoresByJudge.get(j.id) ?? [];
    if (theirScores.length === 0) {
      continue; // no real judging activity in this fixture to seed for them
    }
    const account = await createUser(j.email, j.name);
    judgeIdMap.set(j.id, account.id);

    const scopedTrackIds = new Set<string>();
    for (const s of theirScores) {
      const proj = fixture.projects.find((p) => p.id === s.project);
      const trackId = proj ? trackIdMap.get(proj.track) : undefined;
      if (trackId) {
        scopedTrackIds.add(trackId);
      }
    }
    await addJudge(event.id, account, [...scopedTrackIds]);
  }

  // jdg_07 (Iva Petrova) gives every one of her scores the same three
  // values — fixtures.json's other deliberate awkward case, "a judge who
  // gave every single project the same score" (DOGFOOD-SPEC.md File 2).
  // Loaded exactly as given, not smoothed over: this is what exercises
  // NormalizationService's σ=0 handling (JUDGING.md §3) against real
  // fixture data rather than only a hand-built unit test.
  for (const s of fixture.scores) {
    const judgeUserId = judgeIdMap.get(s.judge);
    const submissionId = submissionIdMap.get(s.project);
    if (!judgeUserId || !submissionId) {
      continue; // judge or project didn't make it in (e.g. prj_41 above)
    }
    const [assignment] = await db
      .insert(judgeAssignments)
      .values({
        eventId: event.id,
        judgeUserId,
        submissionId,
        status: "completed",
        assignedByUserId: organizer.id,
      })
      .returning();

    const rawWeighted =
      s.criteria.functionality * 0.34 + s.criteria.quality * 0.33 + s.criteria.innovation * 0.33;
    const [score] = await db
      .insert(scoresTable)
      .values({
        judgeAssignmentId: assignment.id,
        rubricId: rubric.id,
        status: "submitted",
        rawWeightedScore: rawWeighted.toFixed(3),
        overallFeedback: s.comment || null,
        submittedAt: new Date(),
      })
      .returning();
    await db.insert(criterionScores).values([
      {
        scoreId: score.id,
        rubricCriterionId: criterionIdByName.get("functionality")!,
        value: s.criteria.functionality.toString(),
      },
      {
        scoreId: score.id,
        rubricCriterionId: criterionIdByName.get("quality")!,
        value: s.criteria.quality.toString(),
      },
      {
        scoreId: score.id,
        rubricCriterionId: criterionIdByName.get("innovation")!,
        value: s.criteria.innovation.toString(),
      },
    ]);
  }

  // --- Four dedicated accounts for run.py (DOGFOOD-SPEC.md File 1/3) -----
  // Not reused from the fixture judges/teams just loaded: these exist so a
  // checker has one clean, unambiguous (own-score, peer-score, participant)
  // triple to probe against this event, without also depending on exactly
  // which fixture judge happened to score which fixture project.
  const checkerJudgeA = await createUser("dogfood-judge-a@hackpulse.local", "Dogfood Judge A");
  const checkerJudgeB = await createUser("dogfood-judge-b@hackpulse.local", "Dogfood Judge B");
  const checkerParticipant = await createUser(
    "dogfood-participant@hackpulse.local",
    "Dogfood Participant",
  );

  const anchorTrackId = trackIdMap.get("trk_04"); // Security — prj_01's and prj_08's track
  const anchorSubmissionId = submissionIdMap.get("prj_01"); // "Glass Signal"
  const otherSubmissionId = submissionIdMap.get("prj_08"); // "North Drift", same track
  if (!anchorTrackId || !anchorSubmissionId || !otherSubmissionId) {
    throw new Error(
      "fixtures.json's trk_04/prj_01/prj_08 didn't load as expected — can't wire up the " +
        "dogfood-judge-a/-b probe assignments run.py's peer_scores check depends on",
    );
  }

  // judge_a is scoped to trk_04 and assigned+scored prj_01 — this is the
  // assignment run.py's judge_scores/peer_scores routes both point at.
  await addJudge(event.id, checkerJudgeA, [anchorTrackId]);
  const judgeAAssignment = await assignAndScore(
    event.id,
    { id: anchorSubmissionId },
    rubric,
    checkerJudgeA,
    organizer,
    [4, 4, 4],
    { id: FIXTURE_JUDGE_A_ASSIGNMENT_ID },
  );

  // judge_b is scoped to the *same* track but assigned to a *different*
  // submission — judge_a's assignment above is the one run.py reads as
  // judge_b and must be refused (403, AssignmentOwnershipGuard).
  await addJudge(event.id, checkerJudgeB, [anchorTrackId]);
  await assignAndScore(
    event.id,
    { id: otherSubmissionId },
    rubric,
    checkerJudgeB,
    organizer,
    [3, 3, 3],
  );

  // A team with no submission at all: POSTing one now, after
  // submissionCloseAt has already passed, is exactly what run.py's "closed
  // event refuses submissions" check exercises — a genuine DEADLINE_PASSED
  // 409, not some unrelated validation error that would also happen to be
  // in the 4xx range for the wrong reason.
  const [checkerTeam] = await db
    .insert(teams)
    .values({
      eventId: event.id,
      name: "Dogfood Probe Team",
      ownerUserId: checkerParticipant.id,
      inviteCode: generateInviteCode(),
    })
    .returning();
  await db.insert(teamMembers).values({ teamId: checkerTeam.id, userId: checkerParticipant.id });

  await computeNormalization(rubric.id);

  // eslint-disable-next-line no-console
  console.log("");
  // eslint-disable-next-line no-console
  console.log(`  gallery       = "/events/${event.id}/gallery"`);
  // eslint-disable-next-line no-console
  console.log(`  submit        = "/events/${event.id}/submissions"`);
  // eslint-disable-next-line no-console
  console.log(`  judge_scores  = "/judging/scores/${judgeAAssignment.id}"`);
  // eslint-disable-next-line no-console
  console.log(`  peer_scores   = "/judging/scores/${judgeAAssignment.id}"`);
  // eslint-disable-next-line no-console
  console.log(`  csv_export    = "/events/${event.id}/export/scores.csv"`);
  // eslint-disable-next-line no-console
  console.log("");
  // eslint-disable-next-line no-console
  console.log("seeded. DOGFOOD 2026 test logins (paste into .dogfood.toml's [auth] section):");
  await printLoginCookie("organizer", "dogfood-organizer@hackpulse.local");
  await printLoginCookie("judge_a", "dogfood-judge-a@hackpulse.local");
  await printLoginCookie("judge_b", "dogfood-judge-b@hackpulse.local");
  await printLoginCookie("participant", "dogfood-participant@hackpulse.local");
}

async function main() {
  const [existingAdmin] = await db
    .select()
    .from(user)
    .where(eq(user.email, "admin1@hackpulse.local"));
  const [existingFixtureEvent] = await db
    .select()
    .from(events)
    .where(eq(events.slug, FIXTURE_EVENT_SLUG));

  if (existingAdmin && existingFixtureEvent) {
    // eslint-disable-next-line no-console
    console.log("Already seeded — skipping (idempotent).");
    return;
  }

  if (existingAdmin) {
    // eslint-disable-next-line no-console
    console.log("Core accounts already seeded; adding the DOGFOOD 2026 fixtures.json data only...");
  } else {
    // eslint-disable-next-line no-console
    console.log("Wiping all existing data...");
    await wipeAllData();

    // eslint-disable-next-line no-console
    console.log("Seeding 10 accounts per role (participant, judge, organizer, admin)...");

    // "judge" and "participant" have no site-wide flag — both roles are
    // granted per-event (event_roles / team membership). "organizer" and
    // "admin" are the two roles that *are* site-wide capabilities, so those
    // get set here; every event below grants judge roles to existing judge
    // accounts and team membership to existing participant accounts, never
    // creating a new user.
    const accounts: Record<string, UserRow> = {};
    for (const role of ROLES) {
      for (let i = 1; i <= ACCOUNTS_PER_ROLE; i++) {
        const email = `${role}${i}@hackpulse.local`;
        const name = `${titleCase(role)} ${i}`;
        accounts[email] = await createUser(email, name, {
          isAdmin: role === "admin",
          canOrganizeEvents: role === "organizer",
        });
      }
    }
    const p = (n: number) => accounts[`participant${n}@hackpulse.local`];
    const j = (n: number) => accounts[`judge${n}@hackpulse.local`];
    const org1 = accounts["organizer1@hackpulse.local"];
    const org2 = accounts["organizer2@hackpulse.local"];

    // eslint-disable-next-line no-console
    console.log("Seeding events (variety of phases, reusing only the accounts above)...");

    // --- Event 1: Cascade Hacks 2026 — active, mid-judging ------------------
    {
      const [event] = await db
        .insert(events)
        .values({
          slug: "cascade-hacks-2026",
          name: "Cascade Hacks 2026",
          description:
            "A weekend-long hackathon for builders working on climate tech, applied AI, and developer tooling. Open to students and professionals alike, with mentorship from working engineers throughout the weekend.",
          bannerImageUrl: BANNER("cascade-hacks-banner"),
          ownerUserId: org1.id,
          timezone: "America/Los_Angeles",
          registrationOpenAt: daysAgo(21),
          registrationCloseAt: daysAgo(7),
          submissionOpenAt: daysAgo(7),
          // Within the homepage's 24h "active" grace window (see
          // EventsService.list's phase filter) — found live: daysAgo(1) sat
          // right on that boundary and the event silently fell into "Past"
          // instead of "Active" despite still being mid-judging.
          submissionCloseAt: hoursAgo(8),
          judgingOpenAt: hoursAgo(8),
          judgingCloseAt: daysFromNow(2),
          status: "judging",
          galleryVisibility: "open",
          votingMode: "quadratic",
          votingAccess: "authenticated",
          scoringMode: "rubric",
          maxTeamSize: 4,
        })
        .returning();
      await db.insert(eventRoles).values({ eventId: event.id, userId: org1.id, role: "organizer" });

      const trackAI = await createTrack(
        event.id,
        "AI & Machine Learning",
        "Applied ML, agents, and tools that make AI genuinely useful, not just novel.",
        0,
      );
      const trackClimate = await createTrack(
        event.id,
        "Climate Tech",
        "Software and hardware projects that measurably reduce emissions or build resilience.",
        1,
      );
      const trackDevTools = await createTrack(
        event.id,
        "Developer Tools",
        "Tools, libraries, and infrastructure that make other developers faster.",
        2,
      );

      await db.insert(prizes).values([
        {
          eventId: event.id,
          trackId: null,
          name: "Grand Prize",
          description: "$5,000 and a fast-tracked interview with our sponsor engineering teams.",
        },
        {
          eventId: event.id,
          trackId: trackAI.id,
          name: "Best in AI & Machine Learning",
          description: "$1,500 in cloud credits.",
        },
        {
          eventId: event.id,
          trackId: trackClimate.id,
          name: "Best in Climate Tech",
          description: "$1,500 and a mentorship session with a climate-tech founder.",
        },
      ]);

      const rubric = await createRubric(event.id, "Main Rubric", 1, 5, [
        {
          name: "Technical Execution",
          description: "Does it work, and is it built well?",
          weight: 0.4,
        },
        { name: "Innovation", description: "How original is the approach?", weight: 0.35 },
        {
          name: "Presentation",
          description: "How clearly is the project explained?",
          weight: 0.25,
        },
      ]);

      const subTriage = await createTeamWithSubmission(
        event.id,
        trackAI.id,
        "Team Photon",
        p(1),
        p(2),
        {
          name: "TriageIQ",
          tagline: "AI-assisted incident triage for on-call engineers",
          description:
            "TriageIQ ingests alert streams and past incident postmortems to rank new alerts by likely severity and suggest the runbook section most likely to resolve them. Built to cut the first five minutes of every on-call page.",
          techTags: ["python", "fastapi", "pgvector", "react"],
          imageSeed: "photon",
          repoSeed: "triageiq",
        },
        daysAgo(2),
      );
      const subGrid = await createTeamWithSubmission(
        event.id,
        trackClimate.id,
        "Green Grid",
        p(3),
        p(4),
        {
          name: "GridSense",
          tagline: "Real-time carbon intensity forecasting for home battery scheduling",
          description:
            "GridSense pulls regional grid carbon-intensity data and forecasts the next 24 hours, then schedules home battery charge/discharge cycles to minimize both cost and emissions.",
          techTags: ["typescript", "next.js", "timescaledb"],
          imageSeed: "greengrid",
          repoSeed: "gridsense",
        },
        daysAgo(1),
      );
      const subDrift = await createTeamWithSubmission(
        event.id,
        trackDevTools.id,
        "Pipeline Wizards",
        p(5),
        p(6),
        {
          name: "DriftCatch",
          tagline: "Catches silent schema drift before it breaks a downstream job",
          description:
            "DriftCatch watches a warehouse's table schemas and diffs them against the contracts declared by downstream dbt models, flagging breaking changes in CI before they ship instead of after a job fails at 3am.",
          techTags: ["go", "postgres", "dbt"],
          imageSeed: "pipeline",
          repoSeed: "driftcatch",
        },
        daysAgo(1),
      );
      const subLecture = await createTeamWithSubmission(
        event.id,
        trackAI.id,
        "Aurora Labs",
        p(7),
        p(8),
        {
          name: "Lecture Loom",
          tagline: "Turns a raw lecture recording into a structured, searchable study guide",
          description:
            "Lecture Loom transcribes a lecture, segments it by topic shift, and generates a study guide with timestamped sections, key definitions, and a short quiz per section, all editable before export.",
          techTags: ["python", "whisper", "react", "postgres"],
          imageSeed: "aurora",
          repoSeed: "lectureloom",
        },
        daysAgo(1),
      );

      await addJudge(event.id, j(1), [trackAI.id, trackClimate.id, trackDevTools.id]);
      await addJudge(event.id, j(2), [trackAI.id, trackClimate.id, trackDevTools.id]);

      // judge1 has fully scored everything; judge2 has one still pending
      // (Lecture Loom), so the judge queue and dashboard both show real,
      // in-progress activity rather than either "empty" or "100% done".
      for (const sub of [subTriage, subGrid, subDrift, subLecture]) {
        await assignAndScore(event.id, sub, rubric, j(1), org1, [4, 5, 4]);
      }
      await assignAndScore(event.id, subTriage, rubric, j(2), org1, [4, 4, 5]);
      await assignAndScore(event.id, subGrid, rubric, j(2), org1, [5, 4, 4]);
      await assignAndScore(event.id, subDrift, rubric, j(2), org1, [3, 4, 4]);
      await assignAndScore(event.id, subLecture, rubric, j(2), org1, null);

      await computeNormalization(rubric.id);
    }

    // --- Event 2: Winter AI Sprint 2025 — archived, fully judged ------------
    {
      const [event] = await db
        .insert(events)
        .values({
          slug: "winter-ai-sprint-2025",
          name: "Winter AI Sprint 2025",
          description:
            "A focused, single-track weekend for agent frameworks and computer vision projects, run in partnership with three regional universities.",
          bannerImageUrl: BANNER("winter-sprint-banner"),
          ownerUserId: org2.id,
          timezone: "America/New_York",
          registrationOpenAt: daysAgo(240),
          registrationCloseAt: daysAgo(220),
          submissionOpenAt: daysAgo(220),
          submissionCloseAt: daysAgo(210),
          judgingOpenAt: daysAgo(210),
          judgingCloseAt: daysAgo(205),
          resultsPublishAt: daysAgo(204),
          status: "archived",
          galleryVisibility: "open",
          votingMode: "disabled",
          votingAccess: "authenticated",
          scoringMode: "rubric",
          maxTeamSize: 4,
        })
        .returning();
      await db.insert(eventRoles).values({ eventId: event.id, userId: org2.id, role: "organizer" });

      const trackNLP = await createTrack(
        event.id,
        "NLP & Agents",
        "Language-model-driven tools and autonomous agents.",
        0,
      );
      const trackCV = await createTrack(
        event.id,
        "Computer Vision",
        "Projects built on image or video understanding.",
        1,
      );

      await db.insert(prizes).values([
        {
          eventId: event.id,
          trackId: null,
          name: "Grand Prize",
          description: "$3,000, split across the winning team.",
        },
        {
          eventId: event.id,
          trackId: trackNLP.id,
          name: "Best in NLP & Agents",
          description: "$1,000 in API credits.",
        },
        {
          eventId: event.id,
          trackId: trackCV.id,
          name: "Best in Computer Vision",
          description: "$1,000 in API credits.",
        },
      ]);

      const rubric = await createRubric(event.id, "Main Rubric", 1, 10, [
        {
          name: "Technical Execution",
          description: "Does it work, and is it built well?",
          weight: 0.35,
        },
        { name: "Creativity", description: "How original is the idea?", weight: 0.35 },
        {
          name: "Impact",
          description: "Would this matter to someone outside the room?",
          weight: 0.3,
        },
      ]);

      const subPrompt = await createTeamWithSubmission(
        event.id,
        trackNLP.id,
        "Team Vertex",
        p(9),
        p(10),
        {
          name: "PromptPilot",
          tagline: "A lightweight framework for multi-step agent workflows with built-in retries",
          description:
            "PromptPilot is a small, dependency-light library for chaining LLM calls into multi-step workflows, with automatic retry-on-malformed-output and a visual trace of every step for debugging.",
          techTags: ["python", "openai", "pytest"],
          imageSeed: "vertex-promptpilot",
          repoSeed: "promptpilot",
        },
        daysAgo(210),
      );
      const subLeaf = await createTeamWithSubmission(
        event.id,
        trackCV.id,
        "Nightshade",
        p(1),
        p(3),
        {
          name: "LeafScan",
          tagline: "Identifies plant disease from a phone photo in under two seconds",
          description:
            "LeafScan runs a small on-device vision model to classify common crop diseases from a single leaf photo, designed to work fully offline for use in low-connectivity farming regions.",
          techTags: ["pytorch", "react-native", "onnx"],
          imageSeed: "nightshade-leafscan",
          repoSeed: "leafscan",
        },
        daysAgo(211),
      );
      const subDigest = await createTeamWithSubmission(
        event.id,
        trackNLP.id,
        "Quantum Leap",
        p(2),
        p(4),
        {
          name: "MeetingDigest",
          tagline: "Turns a meeting recording into decisions, owners, and due dates",
          description:
            "MeetingDigest transcribes a meeting and extracts a structured list of decisions made, action items with an assigned owner, and any dates mentioned, posted straight to the team's task tracker.",
          techTags: ["typescript", "whisper", "postgres"],
          imageSeed: "quantum-meetingdigest",
          repoSeed: "meetingdigest",
        },
        daysAgo(210),
      );

      await addJudge(event.id, j(3), [trackNLP.id, trackCV.id]);
      await addJudge(event.id, j(4), [trackNLP.id, trackCV.id]);
      for (const [sub, valuesA, valuesB] of [
        [subPrompt, [8, 9, 7], [7, 8, 8]],
        [subLeaf, [9, 8, 9], [9, 9, 8]],
        [subDigest, [7, 7, 8], [8, 7, 7]],
      ] as const) {
        await assignAndScore(event.id, sub, rubric, j(3), org2, [...valuesA]);
        await assignAndScore(event.id, sub, rubric, j(4), org2, [...valuesB]);
      }
      await computeNormalization(rubric.id);
    }

    // --- Event 3: Open Source Weekend — archived, different theme ----------
    {
      const [event] = await db
        .insert(events)
        .values({
          slug: "open-source-weekend",
          name: "Open Source Weekend",
          description:
            "A weekend for improving the developer tools and docs everyone complains about but nobody fixes. Every submission had to be a real, usable OSS project by Sunday night.",
          bannerImageUrl: BANNER("oss-weekend-banner"),
          ownerUserId: org2.id,
          timezone: "UTC",
          registrationOpenAt: daysAgo(75),
          registrationCloseAt: daysAgo(62),
          submissionOpenAt: daysAgo(62),
          submissionCloseAt: daysAgo(60),
          judgingOpenAt: daysAgo(60),
          judgingCloseAt: daysAgo(56),
          resultsPublishAt: daysAgo(55),
          status: "archived",
          galleryVisibility: "open",
          votingMode: "single_vote",
          votingAccess: "open_link",
          // Pairwise (Bradley-Terry) rather than rubric — deliberately, so
          // the seed data actually demonstrates the Pairwise Mode bonus
          // feature out of the box instead of leaving it something a judge
          // has to build a test event to ever see. Found live: every
          // seeded event used rubric scoring, so nothing in the default
          // demo ever exercised this path even though it's fully built.
          scoringMode: "pairwise",
          maxTeamSize: 3,
        })
        .returning();
      await db.insert(eventRoles).values({ eventId: event.id, userId: org2.id, role: "organizer" });

      const trackTooling = await createTrack(
        event.id,
        "Tooling",
        "CLIs, linters, codegen — things that run in a terminal or CI.",
        0,
      );
      const trackDX = await createTrack(
        event.id,
        "Documentation & DX",
        "Docs, onboarding flows, and anything that shortens a new contributor's first hour.",
        1,
      );

      await db.insert(prizes).values([
        {
          eventId: event.id,
          trackId: null,
          name: "Grand Prize",
          description: "$2,000 and a shout-out on the sponsor's engineering blog.",
        },
      ]);

      const subLint = await createTeamWithSubmission(
        event.id,
        trackTooling.id,
        "Team Anchor",
        p(5),
        p(7),
        {
          name: "LintFlow",
          tagline: "Runs only the lint rules relevant to the lines you actually changed",
          description:
            "LintFlow diffs a PR against its base branch and runs only the lint rules that apply to the changed lines, cutting CI lint time on large monorepos from minutes to seconds.",
          techTags: ["rust", "eslint", "github-actions"],
          imageSeed: "anchor-lintflow",
          repoSeed: "lintflow",
        },
        daysAgo(60),
      );
      const subOnboard = await createTeamWithSubmission(
        event.id,
        trackDX.id,
        "Byte Size",
        p(6),
        p(8),
        {
          name: "OnboardKit",
          tagline: "Generates a working local dev setup script from your existing README",
          description:
            "OnboardKit parses a repo's README and package manifests to generate a single onboarding script that gets a new contributor from `git clone` to a running dev server, flagging any steps it couldn't infer.",
          techTags: ["typescript", "node"],
          imageSeed: "bytesize-onboardkit",
          repoSeed: "onboardkit",
        },
        daysAgo(61),
      );
      const subSchema = await createTeamWithSubmission(
        event.id,
        trackTooling.id,
        "Nullable",
        p(9),
        p(1),
        {
          name: "SchemaGuard",
          tagline: "Fails CI when a migration would break a currently-deployed API version",
          description:
            "SchemaGuard checks a pending database migration against the API's currently-deployed OpenAPI spec and fails CI if the migration would drop or narrow a column the live API still depends on.",
          techTags: ["go", "postgres", "openapi"],
          imageSeed: "nullable-schemaguard",
          repoSeed: "schemaguard",
        },
        daysAgo(60),
      );
      // A second Documentation & DX submission — pairwise comparison needs
      // at least two submissions in the same track to compare at all
      // (PairwiseService.getNextPair), and OnboardKit was the only one here
      // before this event moved to pairwise scoring.
      const subDocDrift = await createTeamWithSubmission(
        event.id,
        trackDX.id,
        "Team Ferrous",
        p(2),
        p(10),
        {
          name: "DocDrift",
          tagline: "Flags README instructions that no longer match the code they describe",
          description:
            "DocDrift diffs a repo's documented setup/usage steps against its actual CLI flags, config keys, and exported functions on every PR, flagging exactly which doc lines drifted out of sync with the code — the specific, narrow thing a full doc-site generator doesn't check for.",
          techTags: ["python", "ast"],
          imageSeed: "ferrous-docdrift",
          repoSeed: "docdrift",
        },
        daysAgo(60),
      );

      await addJudge(event.id, j(5), [trackTooling.id, trackDX.id]);
      await addJudge(event.id, j(6), [trackTooling.id, trackDX.id]);
      // Both judges prefer the same side of each pair — a clean, easy-to-read
      // 2-0 record either way, not because real judges always agree but
      // because this is seed data meant to demonstrate the ranking clearly,
      // not model realistic disagreement (that's what Cascade Hacks'
      // z-score example is for).
      await seedPairwiseTrack(
        event.id,
        trackTooling.id,
        [subLint.id, subSchema.id],
        [
          { judgeUserId: j(5).id, a: subSchema.id, b: subLint.id, winner: "a" },
          { judgeUserId: j(6).id, a: subSchema.id, b: subLint.id, winner: "a" },
        ],
      );
      await seedPairwiseTrack(
        event.id,
        trackDX.id,
        [subOnboard.id, subDocDrift.id],
        [
          { judgeUserId: j(5).id, a: subOnboard.id, b: subDocDrift.id, winner: "a" },
          { judgeUserId: j(6).id, a: subOnboard.id, b: subDocDrift.id, winner: "a" },
        ],
      );
    }

    // --- Event 4: Spring Builders 2026 — upcoming, registration open -------
    {
      const [event] = await db
        .insert(events)
        .values({
          slug: "spring-builders-2026",
          name: "Spring Builders 2026",
          description:
            "A fintech- and health-tech-focused hackathon for teams ready to build something they'd actually want to keep running after the weekend ends. Registration is open now.",
          bannerImageUrl: BANNER("spring-builders-banner"),
          ownerUserId: org1.id,
          timezone: "America/Chicago",
          registrationOpenAt: daysAgo(3),
          registrationCloseAt: daysFromNow(10),
          submissionOpenAt: daysFromNow(10),
          submissionCloseAt: daysFromNow(17),
          judgingOpenAt: daysFromNow(18),
          judgingCloseAt: daysFromNow(20),
          status: "registration_open",
          galleryVisibility: "hidden",
          votingMode: "disabled",
          votingAccess: "authenticated",
          scoringMode: "rubric",
          maxTeamSize: 4,
        })
        .returning();
      await db.insert(eventRoles).values({ eventId: event.id, userId: org1.id, role: "organizer" });

      const trackFintech = await createTrack(
        event.id,
        "Fintech",
        "Payments, budgeting, lending, and everything adjacent.",
        0,
      );
      const trackHealth = await createTrack(
        event.id,
        "Health Tech",
        "Patient-facing or clinician-facing tools.",
        1,
      );

      await db.insert(prizes).values([
        {
          eventId: event.id,
          trackId: null,
          name: "Grand Prize",
          description: "$4,000 and office hours with our sponsor's product team.",
        },
      ]);

      await createRubric(event.id, "Main Rubric", 1, 5, [
        {
          name: "Technical Execution",
          description: "Does it work, and is it built well?",
          weight: 0.4,
        },
        { name: "Innovation", description: "How original is the approach?", weight: 0.3 },
        { name: "Presentation", description: "How clearly is the project explained?", weight: 0.3 },
      ]);

      // Registration is open, teams have formed, but submissions don't open
      // for another 10 days — no submission rows at all yet is the honest
      // "early" state, not a draft that shouldn't exist yet either.
      await db.insert(teams).values([
        {
          eventId: event.id,
          name: "Team Basecamp",
          ownerUserId: p(3).id,
          inviteCode: generateInviteCode(),
        },
        {
          eventId: event.id,
          name: "Team Northwind",
          ownerUserId: p(4).id,
          inviteCode: generateInviteCode(),
        },
      ]);
      const [basecamp] = await db
        .select()
        .from(teams)
        .where(and(eq(teams.eventId, event.id), eq(teams.name, "Team Basecamp")));
      const [northwind] = await db
        .select()
        .from(teams)
        .where(and(eq(teams.eventId, event.id), eq(teams.name, "Team Northwind")));
      await db.insert(teamMembers).values([
        { teamId: basecamp.id, userId: p(3).id },
        { teamId: basecamp.id, userId: p(9).id },
        { teamId: northwind.id, userId: p(4).id },
        { teamId: northwind.id, userId: p(10).id },
      ]);
      void trackFintech;
      void trackHealth;
    }

    // --- Event 5: Night Market Makers -- manual mode, rubric, judging ------
    // The first four events are all automatic mode; this and the next one
    // exist specifically to cover manual mode too (requested explicitly:
    // "automated status, manual status, normal judging, pairwise judging").
    // All six lifecycle timestamps are omitted (manual mode's own signal,
    // FR-EVT-06), status is set directly to "judging" (seed.ts writes rows
    // straight to the DB, sidestepping the API's own sequential-status rule
    // -- see the file header comment), and every assignment below is left
    // unscored on purpose: a judge signing in should find a real, untouched
    // queue to work through, not an already-finished example.
    {
      const [event] = await db
        .insert(events)
        .values({
          slug: "night-market-makers",
          name: "Night Market Makers",
          description:
            "A manual-mode hackathon for local commerce and civic tools, run entirely on the organizer's own clock rather than pre-set dates. Judging is open now.",
          // No bannerImageUrl -- demonstrates EventBannerOrDefault's own
          // no-image fallback, a real code path none of the first four
          // events exercise (every one of them has a real banner set).
          ownerUserId: org1.id,
          timezone: "America/Denver",
          status: "judging",
          galleryVisibility: "open",
          votingMode: "disabled",
          votingAccess: "authenticated",
          scoringMode: "rubric",
          maxTeamSize: 4,
        })
        .returning();
      await db.insert(eventRoles).values({ eventId: event.id, userId: org1.id, role: "organizer" });

      const trackRetail = await createTrack(
        event.id,
        "Retail & Commerce",
        "Tools for small shops, markets, and the people who run them.",
        0,
      );
      const trackCivic = await createTrack(
        event.id,
        "Civic Tech",
        "Software that makes a local government or community service easier to use.",
        1,
      );

      await db.insert(prizes).values([
        {
          eventId: event.id,
          trackId: null,
          name: "Grand Prize",
          description: "$2,500, split across the winning team.",
        },
        // winnerCount: 2 -- deliberately the one prize in the seed data with
        // more than one winner, so that feature (FR-EVT-01) is actually
        // demonstrated out of the box instead of only reachable by editing
        // a prize yourself. Every other seeded prize defaults to 1.
        {
          eventId: event.id,
          trackId: trackRetail.id,
          name: "Best in Retail & Commerce",
          description: "$750 each, awarded to the top two entries in this track.",
          winnerCount: 2,
        },
      ]);

      const rubric = await createRubric(event.id, "Main Rubric", 1, 5, [
        {
          name: "Technical Execution",
          description: "Does it work, and is it built well?",
          weight: 0.4,
        },
        { name: "Innovation", description: "How original is the approach?", weight: 0.35 },
        {
          name: "Presentation",
          description: "How clearly is the project explained?",
          weight: 0.25,
        },
      ]);

      const subQueue = await createTeamWithSubmission(
        event.id,
        trackRetail.id,
        "Corner Stall",
        p(1),
        p(6),
        {
          name: "QueueLess",
          tagline:
            "Lets a market stall take orders and payment before the customer reaches the front",
          description:
            "QueueLess gives a small stall a single shareable link where a customer can browse what's left, order, and pay from their own phone while still in line, so the person at the front just hands over a bag instead of running the whole transaction there.",
          techTags: ["typescript", "next.js", "stripe"],
          repoSeed: "queueless",
        },
        new Date(),
      );
      const subPothole = await createTeamWithSubmission(
        event.id,
        trackCivic.id,
        "Civic Signal",
        p(2),
        p(7),
        {
          name: "PotholeReport",
          tagline:
            "Turns a photo of a pothole into a routed, trackable request to the right city department",
          description:
            "PotholeReport takes a photo and a location, figures out which city department actually owns that stretch of road, and files a trackable request on the reporter's behalf, following up automatically if it goes quiet.",
          techTags: ["python", "postgis", "react"],
          repoSeed: "potholereport",
        },
        new Date(),
      );

      await addJudge(event.id, j(7), [trackRetail.id, trackCivic.id]);
      await addJudge(event.id, j(8), [trackRetail.id, trackCivic.id]);
      // Both judges assigned to both submissions, nothing scored yet -- a
      // real, untouched queue for whoever signs in as judge7 or judge8 to
      // work through, the manual-mode/rubric-judging analog of Spring
      // Builders 2026's "too early to judge anything" end of the spectrum.
      for (const sub of [subQueue, subPothole]) {
        await assignAndScore(event.id, sub, rubric, j(7), org1, null);
        await assignAndScore(event.id, sub, rubric, j(8), org1, null);
      }
    }

    // --- Event 6: Late Night Builders -- manual mode, pairwise, judging ----
    {
      const [event] = await db
        .insert(events)
        .values({
          slug: "late-night-builders",
          name: "Late Night Builders",
          description:
            "A small, manual-mode game jam judged entirely by head-to-head comparison rather than a scorecard. Judging is open now.",
          // No bannerImageUrl here either, same reasoning as Night Market
          // Makers above.
          ownerUserId: org2.id,
          timezone: "Europe/London",
          status: "judging",
          // participants_only -- deliberately the one seeded event using
          // this gallery setting; the other four use "open" or "hidden".
          galleryVisibility: "participants_only",
          votingMode: "disabled",
          votingAccess: "authenticated",
          scoringMode: "pairwise",
          maxTeamSize: 4,
        })
        .returning();
      await db.insert(eventRoles).values({ eventId: event.id, userId: org2.id, role: "organizer" });

      // One track, three submissions -- three possible pairs, deliberately
      // simpler than Open Source Weekend's two-track pairwise setup, so
      // there's a second, smaller shape of pairwise event in the seed data
      // too, not just a second copy of the same one.
      const trackGames = await createTrack(
        event.id,
        "Games & Play",
        "Anything genuinely playable by the end of the weekend.",
        0,
      );

      await db.insert(prizes).values([
        {
          eventId: event.id,
          trackId: null,
          name: "Grand Prize",
          description: "$1,500, split across the winning team.",
        },
      ]);

      const subPixel = await createTeamWithSubmission(
        event.id,
        trackGames.id,
        "Couch Coop",
        p(3),
        p(8),
        {
          name: "PixelDrift",
          tagline: "A four-player couch racer where the track redraws itself every lap",
          description:
            "PixelDrift is a local-multiplayer racer where the track's own geometry shifts a little after every lap, so memorizing a racing line only helps for so long. Built for four controllers on one screen.",
          techTags: ["godot", "gdscript"],
          repoSeed: "pixeldrift",
        },
        new Date(),
      );
      const subEcho = await createTeamWithSubmission(
        event.id,
        trackGames.id,
        "Static Bloom",
        p(4),
        p(9),
        {
          name: "EchoQuest",
          tagline:
            "A text adventure narrated by a small generated soundscape instead of static music",
          description:
            "EchoQuest is a text adventure where each room's ambience (footsteps, weather, distant voices) is generated from the room's own description, instead of one looping soundtrack playing under everything.",
          techTags: ["typescript", "web-audio-api"],
          repoSeed: "echoquest",
        },
        new Date(),
      );
      const subTiny = await createTeamWithSubmission(
        event.id,
        trackGames.id,
        "Small Scale Games",
        p(5),
        p(10),
        {
          name: "TinyRealm",
          tagline: "A city builder that fits entirely on one screen, no camera panning at all",
          description:
            "TinyRealm is a city builder deliberately capped at a map size that fits on one screen at all times, forcing every placement decision to trade off against something else already there instead of just building further out.",
          techTags: ["typescript", "canvas"],
          repoSeed: "tinyrealm",
        },
        new Date(),
      );

      await addJudge(event.id, j(9), [trackGames.id]);
      await addJudge(event.id, j(10), [trackGames.id]);
      void subPixel;
      void subEcho;
      void subTiny;
      // No comparisons cast here on purpose (unlike Open Source Weekend,
      // which is fully judged and archived): this is the fresh, "nothing
      // compared yet" pairwise queue, for judge9 or judge10 to actually
      // work through themselves rather than just read an already-finished
      // example. Bradley-Terry rankings only get computed once real
      // comparisons exist to compute them from.
    }

    // eslint-disable-next-line no-console
    console.log(
      "Seed complete: 40 accounts + 6 events (Cascade Hacks 2026, Winter AI Sprint 2025,",
    );
    // eslint-disable-next-line no-console
    console.log(
      "  Open Source Weekend, Spring Builders 2026, Night Market Makers, Late Night Builders).",
    );
    // eslint-disable-next-line no-console
    console.log("  Password for all accounts: " + PASSWORD);
    // eslint-disable-next-line no-console
    console.log("  participant1..10@hackpulse.local");
    // eslint-disable-next-line no-console
    console.log("  judge1..10@hackpulse.local");
    // eslint-disable-next-line no-console
    console.log("  organizer1..10@hackpulse.local (canOrganizeEvents)");
    // eslint-disable-next-line no-console
    console.log("  admin1..10@hackpulse.local (isAdmin)");
  }

  if (!existingFixtureEvent) {
    await loadDogfoodFixtures();
  }
}

main()
  .then(async () => {
    await pool.end();
    process.exit(0);
  })
  .catch(async (err) => {
    // eslint-disable-next-line no-console
    console.error(err);
    await pool.end();
    process.exit(1);
  });
