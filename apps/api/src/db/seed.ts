import "dotenv/config";
import "reflect-metadata";
import { eq } from "drizzle-orm";
import { db, pool } from "./client";
import { auth } from "../auth/auth.config";
import {
  events,
  eventRoles,
  judgeTrackScopes,
  tracks,
  rubrics,
  rubricCriteria,
  teams,
  teamMembers,
  submissions,
  judgeAssignments,
  scores,
  criterionScores,
  user,
} from "./schema";

const DEMO_SLUG = "demo-hackathon";
const PASSWORD = "correct-horse-battery";

async function ensureUser(
  email: string,
  name: string,
  extra?: { isAdmin?: boolean; canOrganizeEvents?: boolean },
) {
  const [existing] = await db.select().from(user).where(eq(user.email, email));
  if (existing) return existing;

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

async function main() {
  const [existingEvent] = await db.select().from(events).where(eq(events.slug, DEMO_SLUG));
  if (existingEvent) {
    // eslint-disable-next-line no-console
    console.log("Already seeded — skipping (idempotent).");
    return;
  }

  // eslint-disable-next-line no-console
  console.log("Seeding fixture data...");

  const admin = await ensureUser("admin@hackpulse.local", "Instance Admin", { isAdmin: true });
  // Deliberately organizer-capable but NOT admin — a concrete example of
  // the two being independent (an admin granted this the same way any
  // admin would, via the profile page's organizer-access toggle).
  const organizer = await ensureUser("organizer@hackpulse.local", "Alex Organizer", {
    canOrganizeEvents: true,
  });
  const judge1 = await ensureUser("judge1@hackpulse.local", "Jordan Judge");
  const judge2 = await ensureUser("judge2@hackpulse.local", "Sam Judge");
  const p1 = await ensureUser("alice@hackpulse.local", "Alice Builder");
  const p2 = await ensureUser("bob@hackpulse.local", "Bob Builder");
  const p3 = await ensureUser("carol@hackpulse.local", "Carol Builder");
  void admin;

  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;

  const [event] = await db
    .insert(events)
    .values({
      slug: DEMO_SLUG,
      name: "Demo Hackathon 2026",
      description: "Seeded fixture event demonstrating the full lifecycle: submit, judge, publish.",
      ownerUserId: organizer.id,
      timezone: "UTC",
      registrationOpenAt: new Date(now - 10 * day),
      registrationCloseAt: new Date(now - 5 * day),
      submissionOpenAt: new Date(now - 5 * day),
      submissionCloseAt: new Date(now + 5 * day),
      judgingOpenAt: new Date(now - 1 * day),
      judgingCloseAt: new Date(now + 6 * day),
      status: "judging",
      galleryVisibility: "open",
      votingMode: "quadratic",
      votingAccess: "authenticated",
      scoringMode: "rubric",
    })
    .returning();

  await db.insert(eventRoles).values({ eventId: event.id, userId: organizer.id, role: "organizer" });

  const [trackAI, trackWeb] = await db
    .insert(tracks)
    .values([
      { eventId: event.id, name: "AI/ML", description: "Machine learning and AI projects", sortOrder: 0 },
      { eventId: event.id, name: "Web & Mobile", description: "Web and mobile applications", sortOrder: 1 },
    ])
    .returning();

  const [judge1Role] = await db
    .insert(eventRoles)
    .values({ eventId: event.id, userId: judge1.id, role: "judge" })
    .returning();
  const [judge2Role] = await db
    .insert(eventRoles)
    .values({ eventId: event.id, userId: judge2.id, role: "judge" })
    .returning();
  await db.insert(judgeTrackScopes).values([
    { eventRoleId: judge1Role.id, trackId: trackAI.id },
    { eventRoleId: judge1Role.id, trackId: trackWeb.id },
    { eventRoleId: judge2Role.id, trackId: trackAI.id },
    { eventRoleId: judge2Role.id, trackId: trackWeb.id },
  ]);

  const [rubric] = await db
    .insert(rubrics)
    .values({ eventId: event.id, trackId: null, name: "Main Rubric", scaleMin: 1, scaleMax: 5 })
    .returning();
  const [critTech, critInnovation, critPresentation] = await db
    .insert(rubricCriteria)
    .values([
      { rubricId: rubric.id, name: "Technical Execution", weight: "0.5000", sortOrder: 0 },
      { rubricId: rubric.id, name: "Innovation", weight: "0.3000", sortOrder: 1 },
      { rubricId: rubric.id, name: "Presentation", weight: "0.2000", sortOrder: 2 },
    ])
    .returning();

  const [teamAlpha] = await db
    .insert(teams)
    .values({ eventId: event.id, name: "Team Alpha", ownerUserId: p1.id, inviteCode: "ALPHA001" })
    .returning();
  await db.insert(teamMembers).values([
    { teamId: teamAlpha.id, userId: p1.id },
    { teamId: teamAlpha.id, userId: p2.id },
  ]);

  const [teamBeta] = await db
    .insert(teams)
    .values({ eventId: event.id, name: "Team Beta", ownerUserId: p3.id, inviteCode: "BETA0002" })
    .returning();
  await db.insert(teamMembers).values({ teamId: teamBeta.id, userId: p3.id });

  const [subAlpha] = await db
    .insert(submissions)
    .values({
      teamId: teamAlpha.id,
      trackId: trackAI.id,
      name: "SmartTriage",
      tagline: "AI-assisted hackathon judge scheduling",
      description: "Uses a lightweight ranking model to balance judge workload across tracks.",
      techTags: ["typescript", "postgres", "nestjs"],
      status: "submitted",
      submittedAt: new Date(now - 2 * day),
      updatedAt: new Date(now - 2 * day),
    })
    .returning();

  const [subBeta] = await db
    .insert(submissions)
    .values({
      teamId: teamBeta.id,
      trackId: trackWeb.id,
      name: "GalleryGlow",
      tagline: "An embeddable, theme-aware hackathon gallery widget",
      description: "Drop-in widget organizers can embed on their own event site.",
      techTags: ["react", "vite"],
      status: "submitted",
      submittedAt: new Date(now - 1 * day),
      updatedAt: new Date(now - 1 * day),
    })
    .returning();

  const [assignAlphaJ1] = await db
    .insert(judgeAssignments)
    .values({ eventId: event.id, judgeUserId: judge1.id, submissionId: subAlpha.id, status: "completed", assignedByUserId: organizer.id })
    .returning();
  const [assignAlphaJ2] = await db
    .insert(judgeAssignments)
    .values({ eventId: event.id, judgeUserId: judge2.id, submissionId: subAlpha.id, status: "completed", assignedByUserId: organizer.id })
    .returning();
  const [assignBetaJ1] = await db
    .insert(judgeAssignments)
    .values({ eventId: event.id, judgeUserId: judge1.id, submissionId: subBeta.id, status: "assigned", assignedByUserId: organizer.id })
    .returning();
  await db.insert(judgeAssignments).values({
    eventId: event.id,
    judgeUserId: judge2.id,
    submissionId: subBeta.id,
    status: "assigned",
    assignedByUserId: organizer.id,
  });
  void assignBetaJ1;

  // Seed two completed scores on subAlpha so the demo shows normalization
  // producing a real result out of the box.
  for (const [assignment, values] of [
    [assignAlphaJ1, [5, 4, 5]],
    [assignAlphaJ2, [4, 4, 3]],
  ] as const) {
    const [score] = await db
      .insert(scores)
      .values({
        judgeAssignmentId: assignment.id,
        rubricId: rubric.id,
        status: "submitted",
        rawWeightedScore: (values[0] * 0.5 + values[1] * 0.3 + values[2] * 0.2).toFixed(3),
        submittedAt: new Date(),
      })
      .returning();
    await db.insert(criterionScores).values([
      { scoreId: score.id, rubricCriterionId: critTech.id, value: values[0].toString() },
      { scoreId: score.id, rubricCriterionId: critInnovation.id, value: values[1].toString() },
      { scoreId: score.id, rubricCriterionId: critPresentation.id, value: values[2].toString() },
    ]);
  }

  // eslint-disable-next-line no-console
  console.log("Seed complete:");
  // eslint-disable-next-line no-console
  console.log("  Organizer : organizer@hackpulse.local / " + PASSWORD);
  // eslint-disable-next-line no-console
  console.log("  Judges    : judge1@hackpulse.local, judge2@hackpulse.local / " + PASSWORD);
  // eslint-disable-next-line no-console
  console.log("  Builders  : alice@, bob@, carol@hackpulse.local / " + PASSWORD);
  // eslint-disable-next-line no-console
  console.log("  Admin     : admin@hackpulse.local / " + PASSWORD);
  // eslint-disable-next-line no-console
  console.log(`  Event     : /events/${event.id} (slug: ${DEMO_SLUG})`);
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
