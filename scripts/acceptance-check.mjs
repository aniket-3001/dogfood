#!/usr/bin/env node
// Self-built acceptance check — NOT the organizers' published suite (that
// doesn't exist yet; see .dogfood.toml's own note on the difference
// between "self_verified" and "acceptance_verified"). This exercises every
// checkable row in TEST-RUNBOOK.md against a real running `docker compose
// up` stack via the actual HTTP API, the same one the web app calls, and
// prints a tier-by-tier pass report — a reproducible, automatable stand-in
// for the manual checklist, not a claim that it IS the organizers' suite.
//
// Usage: docker compose up -d, wait for it to be healthy, then:
//   node scripts/acceptance-check.mjs
//
// Requires the seeded accounts (see README.md / SEED-DATA.md) to exist,
// i.e. run this against a freshly seeded instance, not one you've since
// wiped by hand.

const BASE = "http://localhost:3001/api/v1";
const WEB = "http://localhost:3000";
const PASSWORD = "helloworld";

const results = []; // { tier, name, pass, detail }
function record(tier, name, pass, detail = "") {
  results.push({ tier, name, pass, detail });
  const mark = pass ? "PASS" : "FAIL";
  console.log(`[${mark}] ${tier}: ${name}${detail ? `: ${detail}` : ""}`);
}

function makeClient() {
  let cookie = "";
  async function call(method, path, body, opts = {}) {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3001",
        ...(cookie ? { Cookie: cookie } : {}),
        ...(opts.headers ?? {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, body: json, headers: res.headers };
  }
  return {
    get: (path, opts) => call("GET", path, undefined, opts),
    post: (path, body, opts) => call("POST", path, body ?? {}, opts),
    patch: (path, body) => call("PATCH", path, body),
    put: (path, body) => call("PUT", path, body),
    login: async (email) => {
      for (let attempt = 0; attempt < 10; attempt++) {
        const r = await call("POST", "/auth/sign-in/email", { email, password: PASSWORD });
        if (r.status !== 429) return r;
        await new Promise((res) => setTimeout(res, 8000));
      }
      throw new Error(`rate-limited signing in as ${email} after 10 retries`);
    },
  };
}

function isoDaysAgo(n) {
  return new Date(Date.now() - n * 86400000).toISOString();
}
function isoDaysFromNow(n) {
  return new Date(Date.now() + n * 86400000).toISOString();
}
function isoSecondsFromNow(n) {
  return new Date(Date.now() + n * 1000).toISOString();
}
// A brief real sleep before computing a "now" timestamp that must land
// strictly after a just-completed server-side write (e.g. a submission's
// submittedAt). Guards against request-latency/clock-skew races without
// pushing the value into the future — see each call site for context.
function clearRace() {
  return new Promise((resolve) => setTimeout(resolve, 1000));
}

// FR-EVT-02: registrationOpenAt must be in the future at creation time,
// but most of this script wants an event that's already live to test
// against immediately (some or all of the six dates in the past). Create
// with a trivial future buffer on *all six*, then PATCH all six back to
// the caller's real values together in one call.
//
// Found live, twice: (1) overriding only registrationOpenAt broke
// whenever the caller's own registrationCloseAt was also in the past,
// since the temporary future open-date then came after the untouched
// past close-date; (2) once FR-EVT-06 started validating the full
// registrationOpenAt<registrationCloseAt<=submissionOpenAt<...<judgingCloseAt
// chain (not just adjacent pairs), overriding only the first two left the
// caller's real (often past) submissionOpenAt sitting *before* the
// temporary future registrationCloseAt during creation, rejected for the
// same reason. Now every field gets a temporary value, all safely
// spaced. The 30s+ buffer (not 2-3s) matters too: patching all six back
// to the real values happens in the very next call, but if a temporary
// value had *already* passed by then, FR-EVT-06's past-date lock would
// refuse to let this helper change it — 30s is far more than any local
// request round-trip needs.
//
// Only "future-ness" is a create-time-only check; ordering is
// re-validated against the merged state on update either way. Not for
// tests that deliberately expect *creation itself* to fail; use a plain
// client.post("/events", ...) for those instead.
async function createAutomaticEvent(client, payload) {
  const dateFields = [
    "registrationOpenAt",
    "registrationCloseAt",
    "submissionOpenAt",
    "submissionCloseAt",
    "judgingOpenAt",
    "judgingCloseAt",
  ];
  const desired = {};
  for (const f of dateFields) {
    if (payload[f] !== undefined) {
      desired[f] = payload[f];
    }
  }
  const created = await client.post("/events", {
    ...payload,
    registrationOpenAt: isoSecondsFromNow(30),
    registrationCloseAt: isoSecondsFromNow(31),
    submissionOpenAt: isoSecondsFromNow(32),
    submissionCloseAt: isoSecondsFromNow(33),
    judgingOpenAt: isoSecondsFromNow(34),
    judgingCloseAt: isoSecondsFromNow(35),
  });
  if (created.status >= 300 || !created.body?.id || Object.keys(desired).length === 0) {
    return created;
  }
  const patched = await client.patch(`/events/${created.body.id}`, desired);
  return patched.status < 300 ? { status: created.status, body: patched.body } : created;
}

async function main() {
  console.log(`Acceptance check starting against ${BASE} / ${WEB}\n`);

  // Health check — everything below depends on this.
  const health = await fetch(`${BASE}/health`).catch(() => null);
  if (!health || !health.ok) {
    console.error("API health check failed. Is `docker compose up` running? Aborting.");
    process.exit(1);
  }

  const organizer = makeClient();
  const organizerLogin = await organizer.login("organizer1@hackpulse.local");
  record(
    "setup",
    "organizer1 can sign in",
    organizerLogin.status === 200,
    `HTTP ${organizerLogin.status}`,
  );

  const wrongPw = await makeClient()
    .login("organizer1@hackpulse.local")
    .then(async (c) => {
      // deliberately wrong password, fresh client
      const bad = makeClient();
      return bad.post("/auth/sign-in/email", {
        email: "organizer1@hackpulse.local",
        password: "wrong-password-123",
      });
    });
  record(
    "T1",
    "Auth: wrong password fails cleanly (not 500)",
    wrongPw.status >= 400 && wrongPw.status < 500,
    `HTTP ${wrongPw.status}`,
  );

  // --- Event creation, tracks, prizes, custom questions -------------------
  const slug = `acceptance-check-${Date.now()}`;
  const createEvent = await createAutomaticEvent(organizer, {
    slug,
    name: "Acceptance Check Event",
    timezone: "UTC",
    registrationOpenAt: isoDaysAgo(1),
    // Found live: registrationCloseAt must now be <= submissionOpenAt
    // (FR-EVT-06's full ordering chain), but team formation below needs
    // registration to *still* be open (now <= registrationCloseAt) at
    // whatever point it happens to run — so both start out generously in
    // the future (back-to-back with each other) and get PATCHed to "now"
    // together right before submissions are needed, same pattern as
    // submissionCloseAt/judgingOpenAt below.
    registrationCloseAt: isoDaysFromNow(5),
    submissionOpenAt: isoDaysFromNow(5),
    // Judging window found live to matter now (FR-EVT-01/02 — previously
    // unenforced), and judgingOpenAt can no longer precede submissionCloseAt
    // (FR-EVT-02's new create/update validation) — generous windows here,
    // both PATCHed to "now" together once every submission is safely in
    // (see the PATCH right after the gate-test submission below), rather
    // than sized to "how long setup should take here," which turned out to
    // be fragile in practice.
    submissionCloseAt: isoDaysFromNow(6),
    judgingOpenAt: isoDaysFromNow(6),
    judgingCloseAt: isoDaysFromNow(7),
    galleryVisibility: "open",
    votingMode: "quadratic",
    votingAccess: "authenticated",
    scoringMode: "rubric",
  });
  record(
    "T1",
    "Event creation",
    createEvent.status === 201 || createEvent.status === 200,
    `HTTP ${createEvent.status}`,
  );
  const eventId = createEvent.body?.id;
  // Every event starts as a hidden draft now, in either lifecycle mode
  // (FR-EVT-05) — make it public so the gallery/search checks further
  // down actually have something to find.
  const makePublic = await organizer.patch(`/events/${eventId}`, {
    status: "registration_open",
  });
  record("T1", "Make event public (draft -> registration_open)", makePublic.status < 300);

  // Requested explicitly ("make sure banner image URL is fully
  // functional"), found live while checking it: bannerImageUrl only ever
  // validated with z.string().url(), which accepts any scheme including
  // javascript: -- exploitable wherever it's rendered as a clickable link
  // (the same class of bug fixed for submission/profile URL fields too).
  // httpUrl() (packages/shared/src/common.ts) now rejects anything but
  // http(s).
  const badBannerScheme = await organizer.patch(`/events/${eventId}`, {
    bannerImageUrl: "javascript:alert(1)",
  });
  record(
    "T1",
    "bannerImageUrl with a javascript: scheme is rejected",
    badBannerScheme.status === 400,
    `HTTP ${badBannerScheme.status}`,
  );
  const goodBannerScheme = await organizer.patch(`/events/${eventId}`, {
    bannerImageUrl: "https://example.com/banner.jpg",
  });
  record(
    "T1",
    "bannerImageUrl with an https:// scheme is accepted",
    goodBannerScheme.status === 200,
    `HTTP ${goodBannerScheme.status}`,
  );

  const track = await organizer.post(`/events/${eventId}/tracks`, {
    name: "General",
    description: "",
  });
  record("T1", "Tracks", track.status === 201 || track.status === 200, `HTTP ${track.status}`);
  const trackId = track.body?.id;

  const prizeEvent = await organizer.post(`/events/${eventId}/prizes`, {
    trackId: null,
    name: "Grand Prize",
    description: "",
  });
  const prizeTrack = await organizer.post(`/events/${eventId}/prizes`, {
    trackId,
    name: "Track Prize",
    description: "",
  });
  record(
    "T1",
    "Prizes (event-wide + track-scoped)",
    prizeEvent.status < 300 && prizeTrack.status < 300,
    `HTTP ${prizeEvent.status}/${prizeTrack.status}`,
  );

  const customQuestion = await organizer.post(`/events/${eventId}/custom-questions`, {
    label: "Elevator pitch",
    type: "text",
    required: true,
  });
  record("T1", "Custom questions", customQuestion.status < 300, `HTTP ${customQuestion.status}`);

  // --- FR-EVT-02: judgingOpenAt can't precede submissionCloseAt ------------
  // Found live: nothing enforced this, though every seeded event happened
  // to get it right by convention. Checked on both create and update.
  const badOrderCreate = await organizer.post("/events", {
    slug: `${slug}-bad-order`,
    name: "Bad Order Event",
    timezone: "UTC",
    registrationOpenAt: isoDaysFromNow(1),
    registrationCloseAt: isoDaysFromNow(2),
    submissionOpenAt: isoDaysFromNow(2),
    submissionCloseAt: isoDaysFromNow(5),
    judgingOpenAt: isoDaysFromNow(1),
    judgingCloseAt: isoDaysFromNow(6),
  });
  record(
    "T1",
    "FR-EVT-02: create rejects judgingOpenAt before submissionCloseAt",
    badOrderCreate.status === 400 && badOrderCreate.body?.error?.code === "VALIDATION_ERROR",
    `HTTP ${badOrderCreate.status}, ${JSON.stringify(badOrderCreate.body)}`,
  );
  const badOrderUpdate = await organizer.patch(`/events/${eventId}`, {
    submissionCloseAt: isoDaysFromNow(7),
  });
  record(
    "T1",
    "FR-EVT-02: update rejects pushing submissionCloseAt past the existing judgingOpenAt",
    badOrderUpdate.status === 400 && badOrderUpdate.body?.error?.code === "VALIDATION_ERROR",
    `HTTP ${badOrderUpdate.status}, ${JSON.stringify(badOrderUpdate.body)}`,
  );

  // --- FR-EVT-05: displayStatus is computed, not the stale stored value --
  // A deliberately mismatched event: status says registration_open but its
  // own submissionOpenAt is already in the past, so a correct reader must
  // report submissions_open regardless of what the stored label says.
  // Events always start as draft now (FR-EVT-05), so "stale registration_open"
  // has to be reconstructed with an explicit make-public step afterward,
  // not set directly at creation.
  const staleEventCreate = await createAutomaticEvent(organizer, {
    slug: `${slug}-stale-status`,
    name: "Stale Status Event",
    timezone: "UTC",
    registrationOpenAt: isoDaysAgo(2),
    // registrationCloseAt <= submissionOpenAt (FR-EVT-06's ordering
    // chain) — no team/submission actions happen on this event, so
    // there's no tension with keeping it in the past too.
    registrationCloseAt: isoDaysAgo(1),
    submissionOpenAt: isoDaysAgo(1),
    submissionCloseAt: isoDaysFromNow(5),
    judgingOpenAt: isoDaysFromNow(6),
    judgingCloseAt: isoDaysFromNow(7),
  });
  const staleEvent = await organizer.patch(`/events/${staleEventCreate.body.id}`, {
    status: "registration_open",
  });
  record(
    "T1",
    "FR-EVT-05: displayStatus reflects reality even when stored status is stale",
    staleEvent.body?.status === "registration_open" &&
      staleEvent.body?.displayStatus === "submissions_open",
    `status=${staleEvent.body?.status}, displayStatus=${staleEvent.body?.displayStatus}`,
  );

  // --- FR-EVT-05: displayStatus auto-advances even out of draft ----------
  // Requested explicitly: status shouldn't be able to sit showing "draft"
  // once its own registrationOpenAt has actually passed, even if nobody
  // ever moved it — draft stays a privacy gate (still hidden from the
  // public via the *stored* status), just not an accurate label anymore.
  const draftAdvanceEvent = await createAutomaticEvent(organizer, {
    slug: `${slug}-draft-advance`,
    name: "Draft Advance Event",
    timezone: "UTC",
    registrationOpenAt: isoDaysAgo(1),
    // registrationCloseAt <= submissionOpenAt: no team/submission actions
    // happen on this event either, so back-to-back with submissionOpenAt
    // is fine.
    registrationCloseAt: isoDaysFromNow(1),
    submissionOpenAt: isoDaysFromNow(1),
    submissionCloseAt: isoDaysFromNow(5),
    judgingOpenAt: isoDaysFromNow(6),
    judgingCloseAt: isoDaysFromNow(7),
  });
  record(
    "T1",
    "FR-EVT-05: draft auto-advances to registration_open once its own window starts",
    draftAdvanceEvent.body?.status === "draft" &&
      draftAdvanceEvent.body?.displayStatus === "registration_open",
    `status=${draftAdvanceEvent.body?.status}, displayStatus=${draftAdvanceEvent.body?.displayStatus}`,
  );

  // --- FR-EVT-02/FR-ABUSE: submission window has a start, not just an end -
  // Found live, requested explicitly: only submissionCloseAt was ever
  // checked, so a team could submit before submissionOpenAt too (e.g.
  // during registration, before the organizer meant submissions to begin).
  const earlySubEvent = await createAutomaticEvent(organizer, {
    slug: `${slug}-early-submission`,
    name: "Early Submission Event",
    timezone: "UTC",
    registrationOpenAt: isoDaysAgo(1),
    // registrationCloseAt <= submissionOpenAt: team formation right below
    // needs registration still open, and submissionOpenAt is a comfortable
    // day out, so back-to-back with it leaves plenty of margin.
    registrationCloseAt: isoDaysFromNow(1),
    submissionOpenAt: isoDaysFromNow(1),
    submissionCloseAt: isoDaysFromNow(5),
    judgingOpenAt: isoDaysFromNow(6),
    judgingCloseAt: isoDaysFromNow(7),
  });
  const earlySubTrack = await organizer.post(`/events/${earlySubEvent.body.id}/tracks`, {
    name: "General",
    description: "",
  });
  const earlySubParticipant = makeClient();
  await earlySubParticipant.login("participant6@hackpulse.local");
  await earlySubParticipant.post(`/events/${earlySubEvent.body.id}/teams`, {
    name: "Too Early Team",
  });
  const earlySub = await earlySubParticipant.post(`/events/${earlySubEvent.body.id}/submissions`, {
    trackId: earlySubTrack.body.id,
    name: "Too Early Project",
  });
  record(
    "T1",
    "FR-EVT-02: submission creation rejected before submissionOpenAt",
    earlySub.status === 409 && earlySub.body?.error?.code === "SUBMISSIONS_NOT_OPEN",
    `HTTP ${earlySub.status}, ${JSON.stringify(earlySub.body)}`,
  );

  // --- FR-JASSIGN: assignment requires the submission window to be over ---
  // Requested explicitly: assigning judges while submissions are still
  // coming in risks the algorithmic rotation missing a late arrival (and
  // re-running it later risks over-assigning the ones already covered,
  // since it doesn't "top up").
  const earlyAssign = await organizer.post(`/events/${earlySubEvent.body.id}/judging/assignments`, {
    strategy: "algorithmic",
    trackId: earlySubTrack.body.id,
    minJudgesPerSubmission: 1,
  });
  record(
    "T1",
    "FR-JASSIGN: assignment rejected before the judging phase starts",
    earlyAssign.status === 409 && earlyAssign.body?.error?.code === "JUDGING_NOT_STARTED",
    `HTTP ${earlyAssign.status}, ${JSON.stringify(earlyAssign.body)}`,
  );

  // --- FR-RESULT: publish also requires the judging window to be over -----
  // Requested explicitly, on top of the existing "everyone judged" gate:
  // zero submissions trivially satisfies "everyone judged", so this proves
  // the judgingCloseAt check independently rather than conflating the two.
  const earlyPublishEvent = await createAutomaticEvent(organizer, {
    slug: `${slug}-early-publish`,
    name: "Early Publish Event",
    timezone: "UTC",
    registrationOpenAt: isoDaysAgo(5),
    registrationCloseAt: isoDaysAgo(4),
    submissionOpenAt: isoDaysAgo(4),
    submissionCloseAt: isoDaysAgo(3),
    judgingOpenAt: isoDaysAgo(2),
    judgingCloseAt: isoDaysFromNow(1),
  });
  const earlyPublish = await organizer.post(`/events/${earlyPublishEvent.body.id}/results/publish`);
  record(
    "T1",
    "FR-RESULT: publish rejected before judgingCloseAt even with nothing to judge",
    earlyPublish.status === 409 && earlyPublish.body?.error?.code === "JUDGING_STILL_OPEN",
    `HTTP ${earlyPublish.status}, ${JSON.stringify(earlyPublish.body)}`,
  );

  // --- Role-based UI action set (backend-enforced role model) ------------
  const participant1 = makeClient();
  await participant1.login("participant1@hackpulse.local");
  const participant2 = makeClient();
  await participant2.login("participant2@hackpulse.local");

  const roleCheckAsParticipant = await participant1.get(`/events/${eventId}/judging/queue`);
  record(
    "T2",
    "Role isolation: participant hitting a judging route is 403",
    roleCheckAsParticipant.status === 403,
    `HTTP ${roleCheckAsParticipant.status}`,
  );

  // --- Teams ----------------------------------------------------------------
  const team = await participant1.post(`/events/${eventId}/teams`, { name: "Acceptance Team" });
  record("T1", "Team formation", team.status < 300, `HTTP ${team.status}`);
  const inviteCode = team.body?.inviteCode;

  const join = await participant2.post("/teams/join", { inviteCode });
  record("T1", "Team join by invite code", join.status < 300, `HTTP ${join.status}`);

  // Team size limit: join 3 more distinct participants (event default max 4), 5th should be rejected.
  const extraMembers = ["participant3", "participant4", "participant5"];
  let sizeLimitHeldAt4 = true;
  for (const email of extraMembers) {
    const c = makeClient();
    await c.login(`${email}@hackpulse.local`);
    const r = await c.post("/teams/join", { inviteCode });
    if (email === "participant5" && r.status < 300) sizeLimitHeldAt4 = false; // 5th member should be rejected (max 4)
  }
  record("T1", "Team size limit enforced (max 4)", sizeLimitHeldAt4);

  // --- FR-RESULT publish-gate fixture, created early on purpose ------------
  // Needs its own team, formed *before* registration closes below, same as
  // the main team above — hence sitting here rather than after the draft
  // submission block that follows, even though it's conceptually about a
  // *different* submission (used later in T3 to prove publish blocks on an
  // unjudged project). A dedicated second track keeps it out of T2's
  // algorithmic assignment call below (that's track-scoped to `trackId`
  // only), so it stays genuinely unassigned/unscored all the way into T3
  // without needing to dodge T2's own queue/scoring logic.
  const gateTrack = await organizer.post(`/events/${eventId}/tracks`, {
    name: "Gate Test Track",
    description: "",
  });
  const participant8 = makeClient();
  await participant8.login("participant8@hackpulse.local");
  await participant8.post(`/events/${eventId}/teams`, { name: "Gate Test Team" });

  // --- Submissions: draft -> submit lifecycle --------------------------------
  // All team formation above (main team + gate-test team) needed
  // registration open; submissions need registrationCloseAt <=
  // submissionOpenAt <= now. Pull both to "now" together, once, right
  // before either submission is created — same clearRace-guarded
  // PATCH-to-now pattern used for the other window pulls in this file.
  await clearRace();
  const openSubmissions = await organizer.patch(`/events/${eventId}`, {
    registrationCloseAt: new Date().toISOString(),
    submissionOpenAt: new Date().toISOString(),
  });
  record(
    "T1",
    "Pull registrationCloseAt/submissionOpenAt to now",
    openSubmissions.status < 300,
    `HTTP ${openSubmissions.status}, ${JSON.stringify(openSubmissions.body)}`,
  );
  await clearRace();
  const draft = await participant1.post(`/events/${eventId}/submissions`, {
    trackId,
    name: "Acceptance Project",
    tagline: "A test submission",
    description: "Exercises the draft -> submit lifecycle.",
  });
  record("T1", "Draft submission created", draft.status < 300, `HTTP ${draft.status}`);
  const submissionId = draft.body?.id;

  // The event has a required custom question (created above) — answer it
  // before submitting, same as the deadline-enforcement check's real
  // "missing required answers" 400 further down does deliberately.
  await participant1.put(`/submissions/${submissionId}/custom-answers`, {
    answers: [{ customQuestionId: customQuestion.body?.id, value: "Ship it." }],
  });

  const submit = await participant1.post(`/submissions/${submissionId}/submit`);
  record("T1", "Submit for judging (fields lock)", submit.status < 300, `HTTP ${submit.status}`);

  const gateSub = await participant8.post(`/events/${eventId}/submissions`, {
    trackId: gateTrack.body.id,
    name: "Deliberately Unjudged Project",
  });
  // Same required custom question as T1's submission above — found live,
  // the first version of this check skipped it and the submission silently
  // stayed in "draft" (never actually became "submitted"), which made
  // every assertion below pass for the wrong reason.
  await participant8.put(`/submissions/${gateSub.body.id}/custom-answers`, {
    answers: [{ customQuestionId: customQuestion.body?.id, value: "Ship it." }],
  });
  await participant8.post(`/submissions/${gateSub.body.id}/submit`);

  // Every submission this event will ever get is now in (nothing later
  // creates a fresh one against it) — atomically pull both windows to "now"
  // so T2's judging window is genuinely open, same reasoning and same
  // no-arbitrary-wait mechanism as pairwiseEvent's PATCH further below.
  // Found live: bare `new Date()` here raced FR-EVT-03's own
  // submissionCloseAt-vs-latest-submittedAt check intermittently ("cannot
  // move earlier than the most recent accepted submission") — the submit
  // just above sets submittedAt server-side, and a same-instant client
  // "now" can land at or before it depending on request latency. clearRace
  // sleeps briefly first so "now" is unambiguously later, without pushing
  // submissionCloseAt into the future (which would just relocate the race
  // to whichever gated call runs next).
  await clearRace();
  const mainWindowsPatch = await organizer.patch(`/events/${eventId}`, {
    submissionCloseAt: new Date().toISOString(),
    judgingOpenAt: new Date().toISOString(),
  });
  record(
    "T2",
    "Pull submission/judging windows to now",
    mainWindowsPatch.status < 300,
    `HTTP ${mainWindowsPatch.status}, ${JSON.stringify(mainWindowsPatch.body)}`,
  );

  // --- Deadline enforcement, server-side -------------------------------------
  // Found live: team formation needs registration still open
  // (now <= registrationCloseAt) but this test also needs submissions
  // already open (now >= submissionOpenAt) — under FR-EVT-06's ordering
  // rule (registrationCloseAt <= submissionOpenAt) those two can no
  // longer both hold at once. An earlier version of this fix tried a
  // fixed offset-plus-wait to straddle that instant, but the fixed offset
  // (a few seconds) turned out too thin once event creation + track +
  // team formation had already eaten into it unpredictably — the
  // submission draft got rejected as "not open yet" (then the *next*
  // call 500'd on `/submissions/undefined/submit` since the draft never
  // existed). Switched to the same robust PATCH-to-now + clearRace
  // pattern used everywhere else in this file instead of guessing a
  // margin.
  const deadlineEvent = await createAutomaticEvent(organizer, {
    slug: `${slug}-deadline`,
    name: "Deadline Test Event",
    timezone: "UTC",
    registrationOpenAt: isoDaysAgo(1),
    registrationCloseAt: isoDaysFromNow(5),
    submissionOpenAt: isoDaysFromNow(5),
    submissionCloseAt: isoDaysFromNow(6),
    judgingOpenAt: isoDaysFromNow(6),
    judgingCloseAt: isoDaysFromNow(7),
  });
  const deadlineTrack = await organizer.post(`/events/${deadlineEvent.body.id}/tracks`, {
    name: "General",
    description: "",
  });
  const deadlineTeam = await participant1.post(`/events/${deadlineEvent.body.id}/teams`, {
    name: "Deadline Team",
  });
  record("T1", "Deadline enforcement: team formed", deadlineTeam.status < 300);
  await clearRace();
  await organizer.patch(`/events/${deadlineEvent.body.id}`, {
    registrationCloseAt: new Date().toISOString(),
    submissionOpenAt: new Date().toISOString(),
    submissionCloseAt: isoSecondsFromNow(3),
  });
  await clearRace();
  const deadlineSub = await participant1.post(`/events/${deadlineEvent.body.id}/submissions`, {
    trackId: deadlineTrack.body.id,
    name: "Late Project",
  });
  record(
    "T1",
    "Deadline enforcement: draft submission created",
    deadlineSub.status < 300,
    `HTTP ${deadlineSub.status}, ${JSON.stringify(deadlineSub.body)}`,
  );
  await new Promise((r) => setTimeout(r, 4000));
  const lateSubmit = await participant1.post(`/submissions/${deadlineSub.body?.id}/submit`);
  record(
    "T1",
    "Deadline enforcement (409, not 500)",
    lateSubmit.status === 409,
    `HTTP ${lateSubmit.status}, ${JSON.stringify(lateSubmit.body)}`,
  );

  // --- Public gallery ---------------------------------------------------------
  const anonGallery = await fetch(`${BASE}/events/${eventId}/gallery`).then((r) => r.json());
  const galleryHasSubmission = anonGallery.items?.some((i) => i.id === submissionId);
  record(
    "T1",
    "Public gallery shows a submitted project to an anonymous visitor",
    galleryHasSubmission,
  );

  const galleryTagFilter = await fetch(`${BASE}/events/${eventId}/gallery?search=Acceptance`).then(
    (r) => r.json(),
  );
  record("T1", "Gallery search filter", (galleryTagFilter.items?.length ?? 0) >= 1);

  // --- T2: Rubric, judge invite, assignment, scoring, normalization -----------
  const rubric = await organizer.post(`/events/${eventId}/judging/rubrics`, {
    name: "Main",
    trackId: null,
    scaleMin: 1,
    scaleMax: 5,
    criteria: [
      { name: "Technical", description: "", weight: 0.6 },
      { name: "Presentation", description: "", weight: 0.4 },
    ],
  });
  record(
    "T2",
    "Weighted rubric created (weights sum to 1.0)",
    rubric.status < 300,
    `HTTP ${rubric.status}`,
  );

  const badRubric = await organizer.post(`/events/${eventId}/judging/rubrics`, {
    name: "Bad",
    trackId: null,
    scaleMin: 1,
    scaleMax: 5,
    criteria: [{ name: "Only", description: "", weight: 0.9 }],
  });
  record(
    "T2",
    "Rubric with weights != 1.0 is rejected",
    badRubric.status >= 400,
    `HTTP ${badRubric.status}`,
  );

  const judge1 = makeClient();
  await judge1.login("judge1@hackpulse.local");
  const judge2 = makeClient();
  await judge2.login("judge2@hackpulse.local");

  const invite = await organizer.post(`/events/${eventId}/judges`, {
    email: "JUDGE1@HACKPULSE.LOCAL",
    trackIds: [trackId],
  });
  record(
    "T2",
    "Judge invitation (case-insensitive email match)",
    invite.status < 300,
    `HTTP ${invite.status}`,
  );
  const myInvites = await judge1.get("/users/me/event-invites");
  const pendingInvite = myInvites.body?.find((i) => i.eventId === eventId);
  const acceptInvite = pendingInvite
    ? await judge1.post(`/events/${eventId}/judge-invites/${pendingInvite.id}/accept`)
    : { status: 0 };
  record("T2", "Judge invite accept", acceptInvite.status < 300, `HTTP ${acceptInvite.status}`);

  const assign = await organizer.post(`/events/${eventId}/judging/assignments`, {
    strategy: "algorithmic",
    trackId,
    minJudgesPerSubmission: 1,
  });
  record(
    "T2",
    "Algorithmic assignment",
    assign.status < 300,
    `HTTP ${assign.status}, ${JSON.stringify(assign.body)}`,
  );

  const queue = await judge1.get(`/events/${eventId}/judging/queue`);
  const myAssignment = queue.body?.[0];
  record(
    "T2",
    "Judge sees assigned submission in queue",
    !!myAssignment,
    myAssignment ? "" : "no assignment found",
  );

  if (myAssignment) {
    const save = await judge1.put(`/judging/scores/${myAssignment.assignment.id}`, {
      overallFeedback: "Good work.",
      criterionScores: [
        { rubricCriterionId: rubric.body.criteria[0].id, value: 5 },
        { rubricCriterionId: rubric.body.criteria[1].id, value: 4 },
      ],
    });
    const submitScore = await judge1.post(`/judging/scores/${myAssignment.assignment.id}/submit`);
    record(
      "T2",
      "Judge scoring (save + submit)",
      save.status < 300 && submitScore.status < 300,
      `HTTP ${save.status}/${submitScore.status}`,
    );
  } else {
    record("T2", "Judge scoring (save + submit)", false, "skipped, no assignment");
  }

  const progress = await organizer.get(`/events/${eventId}/judging/progress`);
  record(
    "T2",
    "Live progress dashboard reflects a submitted score",
    progress.body?.byJudge?.some((j) => j.completed > 0) ?? false,
  );

  const normProof = await organizer.get(
    `/events/${eventId}/judging/results/normalization-proof?rubricId=${rubric.body.id}`,
  );
  record(
    "T2",
    "Cross-judge normalization proof endpoint responds",
    normProof.status === 200,
    `HTTP ${normProof.status}`,
  );

  const csvExport = await organizer.get(`/events/${eventId}/export/scores.csv`);
  record("T2", "CSV export (scores)", csvExport.status === 200);

  // --- T2: Algorithmic assignment is load-balanced, not blind rotation ------
  // Found live, reported directly: 3 judges scoped narrow -> broad (1, 2,
  // and all 3 tracks), 1 submission per track, minJudgesPerSubmission=2.
  // The old round-robin `offset` reset to 0 on every call (i.e. every
  // track), so the narrowest-scoped judge could end up with 0 assignments
  // while the broadest got 3. Mirrors that shape with 2 tracks/2 judges:
  // judgeNarrow scoped only to trackNarrow, judgeBroad scoped to both.
  // With load-balancing plus the fewest-scopes tie-break (both start tied
  // at 0 load), judgeNarrow must be picked for trackNarrow's one seat, or
  // they'd never get used at all.
  const lbEvent = await createAutomaticEvent(organizer, {
    slug: `${slug}-loadbalance`,
    name: "Load Balance Test Event",
    timezone: "UTC",
    registrationOpenAt: isoDaysAgo(1),
    registrationCloseAt: isoDaysFromNow(5),
    submissionOpenAt: isoDaysFromNow(5),
    submissionCloseAt: isoDaysFromNow(6),
    judgingOpenAt: isoDaysFromNow(6),
    judgingCloseAt: isoDaysFromNow(7),
  });
  const lbTrackNarrow = await organizer.post(`/events/${lbEvent.body.id}/tracks`, {
    name: "Narrow",
    description: "",
  });
  const lbTrackBroad = await organizer.post(`/events/${lbEvent.body.id}/tracks`, {
    name: "Broad",
    description: "",
  });
  const judgeNarrow = makeClient();
  await judgeNarrow.login("judge6@hackpulse.local");
  const judgeBroad = makeClient();
  await judgeBroad.login("judge7@hackpulse.local");
  for (const [email, trackIds] of [
    ["judge6@hackpulse.local", [lbTrackNarrow.body.id]],
    ["judge7@hackpulse.local", [lbTrackNarrow.body.id, lbTrackBroad.body.id]],
  ]) {
    await organizer.post(`/events/${lbEvent.body.id}/judges`, { email, trackIds });
  }
  const lbInvites = await organizer.get(`/events/${lbEvent.body.id}/judges`);
  const narrowInvite = lbInvites.body?.find((x) => x.email === "judge6@hackpulse.local");
  const broadInvite = lbInvites.body?.find((x) => x.email === "judge7@hackpulse.local");
  await judgeNarrow.post(
    `/events/${lbEvent.body.id}/judge-invites/${narrowInvite.inviteId}/accept`,
  );
  await judgeBroad.post(`/events/${lbEvent.body.id}/judge-invites/${broadInvite.inviteId}/accept`);

  const lbParticipant1 = makeClient();
  await lbParticipant1.login("participant4@hackpulse.local");
  await lbParticipant1.post(`/events/${lbEvent.body.id}/teams`, { name: "LB Team Narrow" });
  const lbParticipant2 = makeClient();
  await lbParticipant2.login("participant5@hackpulse.local");
  await lbParticipant2.post(`/events/${lbEvent.body.id}/teams`, { name: "LB Team Broad" });
  await clearRace();
  await organizer.patch(`/events/${lbEvent.body.id}`, {
    registrationCloseAt: new Date().toISOString(),
    submissionOpenAt: new Date().toISOString(),
  });
  await clearRace();
  const lbSubNarrow = await lbParticipant1.post(`/events/${lbEvent.body.id}/submissions`, {
    trackId: lbTrackNarrow.body.id,
    name: "Narrow Project",
  });
  await lbParticipant1.post(`/submissions/${lbSubNarrow.body.id}/submit`);
  const lbSubBroad = await lbParticipant2.post(`/events/${lbEvent.body.id}/submissions`, {
    trackId: lbTrackBroad.body.id,
    name: "Broad Project",
  });
  await lbParticipant2.post(`/submissions/${lbSubBroad.body.id}/submit`);

  await clearRace();
  await organizer.patch(`/events/${lbEvent.body.id}`, {
    submissionCloseAt: new Date().toISOString(),
    judgingOpenAt: new Date().toISOString(),
  });
  await clearRace();
  const lbAssignNarrow = await organizer.post(`/events/${lbEvent.body.id}/judging/assignments`, {
    strategy: "algorithmic",
    trackId: lbTrackNarrow.body.id,
    minJudgesPerSubmission: 1,
  });
  const lbAssignBroad = await organizer.post(`/events/${lbEvent.body.id}/judging/assignments`, {
    strategy: "algorithmic",
    trackId: lbTrackBroad.body.id,
    minJudgesPerSubmission: 1,
  });
  const narrowGotPicked = lbAssignNarrow.body?.created?.some(
    (a) => a.judgeUserId === narrowInvite.userId,
  );
  record(
    "T2",
    "Load-balanced assignment: narrowly-scoped judge isn't starved out",
    narrowGotPicked === true,
    `narrow track assigned: ${JSON.stringify(lbAssignNarrow.body?.created?.map((a) => a.judgeUserId))}, broad track assigned: ${JSON.stringify(lbAssignBroad.body?.created?.map((a) => a.judgeUserId))}`,
  );

  // --- T2: assignment gated on the judging phase, not just submission close --
  // Requested explicitly: an organizer shouldn't be able to assign judges
  // the moment submissions close if judgingOpenAt is still a deliberate
  // gap later. Found live: this used to check submissionCloseAt instead
  // of judgingOpenAt, so it fired the moment submissions closed even when
  // judgingOpenAt was still comfortably in the future.
  const phaseGateEvent = await createAutomaticEvent(organizer, {
    slug: `${slug}-phase-gate`,
    name: "Judging Phase Gate Test Event",
    timezone: "UTC",
    registrationOpenAt: isoDaysAgo(1),
    registrationCloseAt: isoDaysFromNow(5),
    submissionOpenAt: isoDaysFromNow(5),
    submissionCloseAt: isoDaysFromNow(6),
    // Deliberately still far in the future — the point of this check.
    judgingOpenAt: isoDaysFromNow(10),
    judgingCloseAt: isoDaysFromNow(11),
  });
  const phaseGateTrack = await organizer.post(`/events/${phaseGateEvent.body.id}/tracks`, {
    name: "General",
    description: "",
  });
  // Only submissionCloseAt/registrationCloseAt/submissionOpenAt pulled to
  // "now" — judgingOpenAt stays isoDaysFromNow(10), untouched.
  await organizer.patch(`/events/${phaseGateEvent.body.id}`, {
    registrationCloseAt: new Date().toISOString(),
    submissionOpenAt: new Date().toISOString(),
  });
  await organizer.patch(`/events/${phaseGateEvent.body.id}`, {
    submissionCloseAt: new Date().toISOString(),
  });
  const phaseGateAssign = await organizer.post(
    `/events/${phaseGateEvent.body.id}/judging/assignments`,
    {
      strategy: "algorithmic",
      trackId: phaseGateTrack.body.id,
      minJudgesPerSubmission: 1,
    },
  );
  record(
    "T2",
    "Assignment blocked once submissions close but before judgingOpenAt",
    phaseGateAssign.status === 409 && phaseGateAssign.body?.error?.code === "JUDGING_NOT_STARTED",
    `HTTP ${phaseGateAssign.status}, ${JSON.stringify(phaseGateAssign.body)}`,
  );

  // --- T2: organizer/judge can't also register as a participant --------------
  // Found live: a judge who'd accepted an invite could still create a
  // team on the same event. TeamsService.assertNotOrganizerOrJudge should
  // block this at all times (draft/registration_open/etc. don't matter —
  // the conflict is structural, not window-gated).
  const registrationBlockEvent = await createAutomaticEvent(organizer, {
    slug: `${slug}-reg-block`,
    name: "Registration Block Test Event",
    timezone: "UTC",
    registrationOpenAt: isoDaysAgo(1),
    registrationCloseAt: isoDaysFromNow(5),
    submissionOpenAt: isoDaysFromNow(5),
    submissionCloseAt: isoDaysFromNow(6),
    judgingOpenAt: isoDaysFromNow(6),
    judgingCloseAt: isoDaysFromNow(7),
  });
  await organizer.patch(`/events/${registrationBlockEvent.body.id}`, {
    status: "registration_open",
  });
  const regBlockTrack = await organizer.post(`/events/${registrationBlockEvent.body.id}/tracks`, {
    name: "General",
    description: "",
  });
  const regBlockJudge = makeClient();
  await regBlockJudge.login("judge8@hackpulse.local");
  const regBlockInvite = await organizer.post(`/events/${registrationBlockEvent.body.id}/judges`, {
    email: "judge8@hackpulse.local",
    trackIds: [regBlockTrack.body.id],
  });
  const regBlockInvites = await organizer.get(`/events/${registrationBlockEvent.body.id}/judges`);
  const regBlockInv = regBlockInvites.body?.find((x) => x.email === "judge8@hackpulse.local");
  await regBlockJudge.post(
    `/events/${registrationBlockEvent.body.id}/judge-invites/${regBlockInv.inviteId}/accept`,
  );
  const regBlockAttempt = await regBlockJudge.post(
    `/events/${registrationBlockEvent.body.id}/teams`,
    { name: "Sneaky Judge Team" },
  );
  record(
    "T2",
    "A judge who accepted an invite can't also form a team on the same event",
    regBlockAttempt.status === 409,
    `HTTP ${regBlockAttempt.status}, ${JSON.stringify(regBlockAttempt.body)}, invite=${regBlockInvite.status}`,
  );
  // Reverse direction: a participant already on a team can't accept an
  // invite to organize/judge the same event either.
  const regBlockParticipant = makeClient();
  await regBlockParticipant.login("participant6@hackpulse.local");
  await regBlockParticipant.post(`/events/${registrationBlockEvent.body.id}/teams`, {
    name: "Real Participant Team",
  });
  await organizer.post(`/events/${registrationBlockEvent.body.id}/judges`, {
    email: "participant6@hackpulse.local",
    trackIds: [regBlockTrack.body.id],
  });
  const regBlockInvites2 = await organizer.get(`/events/${registrationBlockEvent.body.id}/judges`);
  const regBlockInv2 = regBlockInvites2.body?.find(
    (x) => x.email === "participant6@hackpulse.local",
  );
  const regBlockAcceptAttempt = await regBlockParticipant.post(
    `/events/${registrationBlockEvent.body.id}/judge-invites/${regBlockInv2.inviteId}/accept`,
  );
  record(
    "T2",
    "A participant already on a team can't accept a judge invite for the same event",
    regBlockAcceptAttempt.status === 409,
    `HTTP ${regBlockAcceptAttempt.status}, ${JSON.stringify(regBlockAcceptAttempt.body)}`,
  );

  // --- T2: FR-JASSIGN-02 conflict-of-interest exclusion -----------------------
  // A real bug once, fixed then, otherwise uncovered by anything above:
  // same-workplace judge vs. team member. Self-contained throwaway event,
  // same reasoning as the pairwise bonus block below — this shouldn't
  // interfere with the T1/T2 event's own assignment/scoring state above.
  const coiEvent = await createAutomaticEvent(organizer, {
    slug: `${slug}-coi`,
    name: "COI Exclusion Test Event",
    timezone: "UTC",
    registrationOpenAt: isoDaysAgo(1),
    // registrationCloseAt <= submissionOpenAt (FR-EVT-06) — team
    // formation below needs registration still open, so this starts far
    // in the future and gets pulled to "now" (together with
    // submissionOpenAt) right before the submission is created.
    registrationCloseAt: isoDaysFromNow(5),
    submissionOpenAt: isoDaysFromNow(5),
    submissionCloseAt: isoDaysFromNow(6),
    // This event only exercises assignment (algorithmic/manual/force),
    // never actual scoring, but assignment itself now requires
    // judgingOpenAt to have passed too (FR-JASSIGN-02) — pulled to "now"
    // alongside submissionCloseAt below, right before the assignment
    // calls that need it.
    judgingOpenAt: isoDaysFromNow(6),
    judgingCloseAt: isoDaysFromNow(7),
  });
  const coiTrack = await organizer.post(`/events/${coiEvent.body.id}/tracks`, {
    name: "General",
    description: "",
  });
  const conflictedJudge = makeClient();
  await conflictedJudge.login("judge3@hackpulse.local");
  const cleanJudge = makeClient();
  await cleanJudge.login("judge4@hackpulse.local");
  const coiP1 = makeClient();
  await coiP1.login("participant3@hackpulse.local");
  const coiP2 = makeClient();
  await coiP2.login("participant4@hackpulse.local");

  await conflictedJudge.patch("/users/me/profile", { workplace: "Acme Robotics" });
  await coiP1.patch("/users/me/profile", { workplace: "Acme Robotics" });
  await cleanJudge.patch("/users/me/profile", { workplace: "Totally Unrelated Inc" });

  const coiTeam = await coiP1.post(`/events/${coiEvent.body.id}/teams`, { name: "Conflict Team" });
  await coiP2.post("/teams/join", { inviteCode: coiTeam.body.inviteCode });
  // Team formation above needed registration open; the submission below
  // needs registrationCloseAt <= submissionOpenAt <= now. Pull both to
  // "now" together, same clearRace-guarded pattern as the main event.
  await clearRace();
  await organizer.patch(`/events/${coiEvent.body.id}`, {
    registrationCloseAt: new Date().toISOString(),
    submissionOpenAt: new Date().toISOString(),
  });
  await clearRace();
  const coiSub = await coiP1.post(`/events/${coiEvent.body.id}/submissions`, {
    trackId: coiTrack.body.id,
    name: "Conflict Test Project",
  });
  await coiP1.post(`/submissions/${coiSub.body.id}/submit`);
  // Assignment now requires submissionCloseAt *and* judgingOpenAt to have
  // passed — pull both to "now" only after the submission above is safely
  // in, same PATCH-to-now mechanism used elsewhere in this script.
  // clearRace avoids racing FR-EVT-03's submissionCloseAt-vs-submittedAt
  // check (see the main event's identical patch above for the full
  // explanation).
  await clearRace();
  await organizer.patch(`/events/${coiEvent.body.id}`, {
    submissionCloseAt: new Date().toISOString(),
    judgingOpenAt: new Date().toISOString(),
  });

  const conflictedJudgeUser = await conflictedJudge.get("/users/me");
  const cleanJudgeUser = await cleanJudge.get("/users/me");
  for (const [client, email] of [
    [conflictedJudge, "judge3@hackpulse.local"],
    [cleanJudge, "judge4@hackpulse.local"],
  ]) {
    const coiInvite = await organizer.post(`/events/${coiEvent.body.id}/judges`, {
      email,
      trackIds: [coiTrack.body.id],
    });
    await client.post(
      `/events/${coiEvent.body.id}/judge-invites/${coiInvite.body.inviteId}/accept`,
    );
  }

  // Same race, opposite direction, as windowEvent's assign call above: the
  // patch inside the loop above only pulled submissionCloseAt to "now"
  // moments ago (indirectly, via coiEvent's own creation/setup timing) —
  // clearRace guards assertSubmissionsClosed the same way.
  await clearRace();
  const coiAlgo = await organizer.post(`/events/${coiEvent.body.id}/judging/assignments`, {
    strategy: "algorithmic",
    trackId: coiTrack.body.id,
    minJudgesPerSubmission: 2,
  });
  const coiAlgoJudgeIds = (coiAlgo.body?.created ?? []).map((a) => a.judgeUserId);
  record(
    "T2",
    "FR-JASSIGN-02: algorithmic assignment excludes a same-workplace judge",
    !coiAlgoJudgeIds.includes(conflictedJudgeUser.body.id) &&
      coiAlgoJudgeIds.includes(cleanJudgeUser.body.id),
    `conflicted excluded: ${!coiAlgoJudgeIds.includes(conflictedJudgeUser.body.id)}, clean included: ${coiAlgoJudgeIds.includes(cleanJudgeUser.body.id)}, HTTP ${coiAlgo.status}, ${JSON.stringify(coiAlgo.body)}`,
  );

  const coiManual = await organizer.post(`/events/${coiEvent.body.id}/judging/assignments`, {
    strategy: "manual",
    submissionIds: [coiSub.body.id],
    judgeUserIds: [conflictedJudgeUser.body.id],
    force: false,
  });
  const coiSkipped = coiManual.body?.skipped?.[0];
  record(
    "T2",
    "FR-JASSIGN-02: manual assignment reports the conflict, doesn't block force override",
    coiManual.body?.created?.length === 0 &&
      !!coiSkipped &&
      coiSkipped.reason.includes("conflict of interest"),
    `HTTP ${coiManual.status}, ${JSON.stringify(coiSkipped)}`,
  );

  const coiForced = await organizer.post(`/events/${coiEvent.body.id}/judging/assignments`, {
    strategy: "manual",
    submissionIds: [coiSub.body.id],
    judgeUserIds: [conflictedJudgeUser.body.id],
    force: true,
  });
  record(
    "T2",
    "FR-JASSIGN-02: force:true overrides the conflict for that pair",
    coiForced.body?.created?.length === 1,
    JSON.stringify(coiForced.body),
  );

  // Unlike every other check above, this block set profile.workplace on
  // real seeded accounts (judge3, judge4, participant3), not just
  // throwaway event data — profiles aren't event-scoped, so that would
  // otherwise persist and pollute the documented pristine-seed state for
  // any *other* event a person tests conflict-of-interest logic against
  // afterward. Reset it back rather than leaving that for someone to
  // notice and clean up by hand.
  await conflictedJudge.patch("/users/me/profile", { workplace: "" });
  await cleanJudge.patch("/users/me/profile", { workplace: "" });
  await coiP1.patch("/users/me/profile", { workplace: "" });

  // --- T2: FR-EVT-01/02 judging window — found live, never enforced ----------
  // An organizer-set field that looked like it mattered but didn't: a judge
  // could score before judgingOpenAt or after judgingCloseAt with nothing
  // stopping them. Only the "not open yet" side is exercised here — the
  // "already closed" side runs the exact same shared check
  // (assertJudgingWindowOpen), already verified live by hand.
  const windowEvent = await createAutomaticEvent(organizer, {
    slug: `${slug}-window`,
    name: "Judging Window Test Event",
    timezone: "UTC",
    registrationOpenAt: isoDaysAgo(1),
    // registrationCloseAt <= submissionOpenAt (FR-EVT-06) — team formation
    // below needs registration still open, so this starts far in the
    // future and gets pulled to "now" (with submissionOpenAt) right
    // before the submission is created.
    registrationCloseAt: isoDaysFromNow(5),
    submissionOpenAt: isoDaysFromNow(5),
    submissionCloseAt: isoDaysFromNow(6),
    // Kept close together deliberately — both get pulled to "now" so
    // assignment succeeds (FR-JASSIGN-02's own judgingOpenAt gate), then
    // this short gap is waited out so judgingCloseAt genuinely passes
    // too, to test scoring rejected as *closed* rather than *not yet
    // open* (that case is no longer independently reachable: assignment
    // itself now requires judgingOpenAt to have already passed, so an
    // assignment can never exist while judging genuinely hasn't opened).
    // Both get overridden by the later PATCH below anyway; only needs to
    // satisfy ordering here.
    judgingOpenAt: isoDaysFromNow(6),
    judgingCloseAt: isoDaysFromNow(7),
  });
  const windowTrack = await organizer.post(`/events/${windowEvent.body.id}/tracks`, {
    name: "General",
    description: "",
  });
  const windowRubric = await organizer.post(`/events/${windowEvent.body.id}/judging/rubrics`, {
    name: "Main",
    trackId: null,
    scaleMin: 1,
    scaleMax: 5,
    criteria: [{ name: "Overall", description: "", weight: 1 }],
  });
  await organizer.post(`/events/${windowEvent.body.id}/judges/self`, {
    trackIds: [windowTrack.body.id],
  });
  const participant9 = makeClient();
  await participant9.login("participant9@hackpulse.local");
  await participant9.post(`/events/${windowEvent.body.id}/teams`, { name: "Window Team" });
  // Team formation above needed registration open; the submission below
  // needs registrationCloseAt <= submissionOpenAt <= now. Pull both to
  // "now" together, same clearRace-guarded pattern as the main event.
  await clearRace();
  await organizer.patch(`/events/${windowEvent.body.id}`, {
    registrationCloseAt: new Date().toISOString(),
    submissionOpenAt: new Date().toISOString(),
  });
  await clearRace();
  const windowSub = await participant9.post(`/events/${windowEvent.body.id}/submissions`, {
    trackId: windowTrack.body.id,
    name: "Window Project",
  });
  await participant9.post(`/submissions/${windowSub.body.id}/submit`);
  // Assignment now requires submissionCloseAt to have passed. judgingOpenAt
  // stays in the future deliberately (that's what this block tests) —
  // still satisfies judgingOpenAt >= submissionCloseAt either way.
  // clearRace avoids racing FR-EVT-03's submissionCloseAt-vs-submittedAt
  // check (see the main event's identical patch above for the full
  // explanation).
  await clearRace();
  // submissionCloseAt and judgingOpenAt pulled to "now" together —
  // assignment requires judgingOpenAt to have passed too now (FR-JASSIGN-02).
  // judgingCloseAt gets a short future buffer here (a few seconds), not
  // "now", so there's a real window to assign and check the queue in
  // before it closes too.
  const windowClosePatch = await organizer.patch(`/events/${windowEvent.body.id}`, {
    submissionCloseAt: new Date().toISOString(),
    judgingOpenAt: new Date().toISOString(),
    judgingCloseAt: isoSecondsFromNow(3),
  });
  record(
    "T2",
    "Pull windowEvent's submission window to now, open a short judging window",
    windowClosePatch.status < 300,
    `HTTP ${windowClosePatch.status}, ${JSON.stringify(windowClosePatch.body)}`,
  );
  // Same race, opposite direction: assertJudgingPhaseStarted checks real
  // wall-clock "now" against the judgingOpenAt just stored above, and
  // firing the very next request immediately can arrive before the clock
  // has actually moved past it. clearRace again here, not just before the
  // patch, closes that gap too.
  await clearRace();
  const windowAssign = await organizer.post(`/events/${windowEvent.body.id}/judging/assignments`, {
    strategy: "manual",
    submissionIds: [windowSub.body.id],
    judgeUserIds: [organizerLogin.body?.user?.id ?? (await organizer.get("/users/me")).body.id],
  });
  record(
    "T2",
    "Assign windowEvent's submission for the judging-window test",
    windowAssign.status < 300,
    `HTTP ${windowAssign.status}, ${JSON.stringify(windowAssign.body)}`,
  );
  const windowQueue = await organizer.get(`/events/${windowEvent.body.id}/judging/queue`);
  const windowEntry = windowQueue.body?.[0];
  // Wait out the short judgingCloseAt buffer set above, so scoring is
  // rejected for being *closed*, not (no longer reachable via this path,
  // now that assignment itself requires judgingOpenAt to have passed)
  // "not yet open".
  await new Promise((r) => setTimeout(r, 3500));
  const windowScoreAttempt = windowEntry
    ? await organizer.put(`/judging/scores/${windowEntry.assignment.id}`, {
        criterionScores: [{ rubricCriterionId: windowRubric.body.criteria[0].id, value: 4 }],
      })
    : { status: 0 };
  record(
    "T2",
    "FR-EVT-01/02: scoring blocked once the judging window has closed",
    windowScoreAttempt.status === 409 &&
      windowScoreAttempt.body?.error?.code === "JUDGING_WINDOW_CLOSED",
    `HTTP ${windowScoreAttempt.status}, ${JSON.stringify(windowScoreAttempt.body)}`,
  );

  // --- T3: Voting, comments, results gate, rate limits, audit log -----------
  // votingAccess is "authenticated" for this event, so voting needs a
  // signed-in caller, not an anonymous X-Voter-Token — a distinct
  // participant (not on the submitting team) to keep the scenario clean.
  const voter = makeClient();
  await voter.login("participant6@hackpulse.local");

  const ballot = await voter.get(`/events/${eventId}/ballot`);
  record("T3", "Voting ballot endpoint reachable", ballot.status === 200, `HTTP ${ballot.status}`);

  // Field is `votes`, not `votesCast` (CastVoteInput) — cost = sqrt(votes)
  // per FR-VOTE-02, so 4 votes costs 2 of the fixed 10-credit budget.
  const voteRes = await voter.post(`/events/${eventId}/votes`, { submissionId, votes: 4 });
  record(
    "T3",
    "Quadratic vote cast (4 votes, cost sqrt(4)=2)",
    voteRes.status < 300 && voteRes.body?.votesCast === 4 && voteRes.body?.costPaid === "2.000",
    `HTTP ${voteRes.status}, ${JSON.stringify(voteRes.body)}`,
  );

  const comment = await participant1.post(`/submissions/${submissionId}/comments`, {
    body: "Nice project!",
  });
  record("T3", "Comment on a gallery project", comment.status < 300, `HTTP ${comment.status}`);

  const resultsBeforePublish = await participant1.get(`/events/${eventId}/results`);
  record(
    "T3",
    "Results hidden before publish (non-organizer)",
    resultsBeforePublish.status === 403,
    `HTTP ${resultsBeforePublish.status}`,
  );

  const tallyBeforePublish = await participant1.get(`/events/${eventId}/votes/tally`);
  record(
    "T3",
    "Vote tally hidden from non-organizer during voting window",
    tallyBeforePublish.status === 403,
    `HTTP ${tallyBeforePublish.status}`,
  );

  // Reported live: an organizer had no discoverable way to check the vote
  // tally before publishing. The backend has always allowed it
  // (FR-RESULT-02 only hides it from non-organizers) — this is the
  // regression test for that, now also surfaced directly in the organizer
  // dashboard's Results tab instead of only via the separate results page.
  const orgTallyBeforePublish = await organizer.get(`/events/${eventId}/votes/tally`);
  record(
    "T3",
    "Organizer CAN view vote tally pre-publish, with the correct total",
    orgTallyBeforePublish.status === 200 &&
      orgTallyBeforePublish.body?.some(
        (r) => r.submissionId === submissionId && r.totalVotes === 4,
      ),
    `HTTP ${orgTallyBeforePublish.status}, ${JSON.stringify(orgTallyBeforePublish.body)}`,
  );

  // --- T3: FR-RESULT publish gate — no submission gets through unjudged -----
  // The event's one T2 submission already has a completed score. gateSub
  // (created early above, on its own track, specifically so T2's
  // algorithmic assignment wouldn't sweep it up) proves the gate actually
  // blocks on a genuinely unjudged submission, then scoring it confirms the
  // gate lifts — both directions, not just one.
  const unjudgedList = await organizer.get(`/events/${eventId}/results/unjudged`);
  record(
    "T3",
    "FR-RESULT: GET results/unjudged lists the unscored submission",
    unjudgedList.status === 200 && unjudgedList.body?.some((s) => s.id === gateSub.body.id),
    `HTTP ${unjudgedList.status}, ${JSON.stringify(unjudgedList.body)}`,
  );

  const blockedPublish = await organizer.post(`/events/${eventId}/results/publish`);
  record(
    "T3",
    "FR-RESULT: publish is blocked (409) while a submission is unjudged",
    blockedPublish.status === 409 && blockedPublish.body?.error?.code === "UNJUDGED_SUBMISSIONS",
    `HTTP ${blockedPublish.status}, ${JSON.stringify(blockedPublish.body)}`,
  );

  // Assign + score the gate submission too, then confirm publish succeeds.
  // gateTrack has no judges yet (it was never part of T2's setup) — self-
  // judge the organizer onto it, same pattern windowEvent/pairwiseEvent
  // already use, rather than re-scoping judge1 onto a second track.
  await organizer.post(`/events/${eventId}/judges/self`, { trackIds: [gateTrack.body.id] });
  // Found live: a self-judging organizer holds *two* eventRoles rows for
  // this event (organizer and judge). The event page's dashboard-link
  // logic used to read only the first via `.find()`, so one of the two
  // links silently disappeared depending on row order — this is the data
  // half of that check (both roles genuinely present server-side); the
  // frontend fix itself isn't exercisable from this API-only script.
  const meAfterSelfJudge = await organizer.get("/users/me");
  const myRolesHere =
    meAfterSelfJudge.body?.eventRoles?.filter((r) => r.eventId === eventId).map((r) => r.role) ??
    [];
  record(
    "T1",
    "Self-judging organizer holds both organizer and judge roles for the event",
    myRolesHere.includes("organizer") && myRolesHere.includes("judge"),
    `roles=${JSON.stringify(myRolesHere)}`,
  );
  await organizer.post(`/events/${eventId}/judging/assignments`, {
    strategy: "manual",
    submissionIds: [gateSub.body.id],
    judgeUserIds: [meAfterSelfJudge.body?.id],
  });
  const gateQueue = await organizer.get(`/events/${eventId}/judging/queue`);
  const gateEntry = gateQueue.body?.find((q) => q.submission.id === gateSub.body.id);
  if (gateEntry) {
    // Every criterion, not just one — the rubric has two (Technical,
    // Presentation, created in T2 above) and submit rejects a partial score.
    await organizer.put(`/judging/scores/${gateEntry.assignment.id}`, {
      criterionScores: rubric.body.criteria.map((c) => ({ rubricCriterionId: c.id, value: 4 })),
    });
    await organizer.post(`/judging/scores/${gateEntry.assignment.id}/submit`);
  }
  // Publish now also requires judgingCloseAt to have passed, not just
  // "everyone's judged" — pull it to "now" only after every score above is
  // safely in, same PATCH-to-now mechanism as submissionCloseAt/
  // judgingOpenAt earlier, for the same reason (no arbitrary wait).
  const closeJudgingPatch = await organizer.patch(`/events/${eventId}`, {
    judgingCloseAt: new Date().toISOString(),
  });
  record(
    "T3",
    "Pull judgingCloseAt to now before publishing",
    closeJudgingPatch.status < 300,
    `HTTP ${closeJudgingPatch.status}, ${JSON.stringify(closeJudgingPatch.body)}`,
  );
  // Same race, opposite direction, as the submission-window patches above:
  // publish() checks real wall-clock "now" against the judgingCloseAt just
  // stored, and firing the request immediately can arrive before the
  // clock has actually moved past it.
  await clearRace();
  const publishAfterScoring = await organizer.post(`/events/${eventId}/results/publish`);
  record(
    "T3",
    "FR-RESULT: publish succeeds once every submission has been judged",
    publishAfterScoring.status < 300,
    `HTTP ${publishAfterScoring.status}, ${JSON.stringify(publishAfterScoring.body)}`,
  );

  const publishedResults = await organizer.get(`/events/${eventId}/results`);
  const publishedVoteRow = publishedResults.body?.voteTally?.find(
    (r) => r.submissionId === submissionId,
  );
  record(
    "T3",
    "Published results' voteTally rows also carry submissionName and teamName",
    typeof publishedVoteRow?.submissionName === "string" &&
      publishedVoteRow.submissionName.length > 0 &&
      typeof publishedVoteRow?.teamName === "string",
    `row=${JSON.stringify(publishedVoteRow)}`,
  );

  const auditVerify = await fetch(`${BASE}/events/${eventId}/audit-log/verify`).then((r) =>
    r.json(),
  );
  record(
    "T3",
    "Public, tamper-evident audit log verify",
    auditVerify.valid === true,
    JSON.stringify(auditVerify),
  );

  // Rate limit: 11 sign-in attempts in quick succession should eventually 429.
  let sawRateLimit = false;
  for (let i = 0; i < 11; i++) {
    const r = await fetch(`${BASE}/auth/sign-in/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3001" },
      body: JSON.stringify({ email: "organizer1@hackpulse.local", password: "wrong" }),
    });
    if (r.status === 429) sawRateLimit = true;
  }
  record("T3", "Sign-in rate limit triggers 429", sawRateLimit);

  // --- T3: track-wise results + prize winnerCount (FR-RESULT, FR-EVT-01) ----
  // Requested directly, with a real reproduction: a rubric's own rankings
  // are event-wide (one scale, every submission ranked together
  // regardless of track), which is a genuinely correct "overall" ranking
  // but had no per-track breakdown anywhere -- and prizes silently
  // assumed exactly one winner each, with no way to configure more.
  const trEvent = await createAutomaticEvent(organizer, {
    slug: `${slug}-track-results`,
    name: "Track Results Test Event",
    timezone: "UTC",
    registrationOpenAt: isoDaysAgo(1),
    registrationCloseAt: isoDaysFromNow(5),
    submissionOpenAt: isoDaysFromNow(5),
    submissionCloseAt: isoDaysFromNow(6),
    judgingOpenAt: isoDaysFromNow(6),
    judgingCloseAt: isoDaysFromNow(7),
  });
  const trTrackA = await organizer.post(`/events/${trEvent.body.id}/tracks`, {
    name: "Track A",
    description: "",
  });
  const trTrackB = await organizer.post(`/events/${trEvent.body.id}/tracks`, {
    name: "Track B",
    description: "",
  });
  const trPrizeA = await organizer.post(`/events/${trEvent.body.id}/prizes`, {
    name: "Track A Runner-ups",
    trackId: trTrackA.body.id,
    winnerCount: 2,
  });
  record(
    "T3",
    "Create prize with winnerCount > 1",
    trPrizeA.status === 201 && trPrizeA.body?.winnerCount === 2,
    `HTTP ${trPrizeA.status}, ${JSON.stringify(trPrizeA.body)}`,
  );
  const trPrizeDefault = await organizer.post(`/events/${trEvent.body.id}/prizes`, {
    name: "Grand Prize",
    trackId: null,
  });
  record(
    "T3",
    "Prize winnerCount defaults to 1 when omitted",
    trPrizeDefault.status === 201 && trPrizeDefault.body?.winnerCount === 1,
    `HTTP ${trPrizeDefault.status}, ${JSON.stringify(trPrizeDefault.body)}`,
  );
  const trPrizePatch = await organizer.patch(
    `/events/${trEvent.body.id}/prizes/${trPrizeA.body.id}`,
    { winnerCount: 3 },
  );
  record(
    "T3",
    "Update an existing prize's winnerCount",
    trPrizePatch.status === 200 && trPrizePatch.body?.winnerCount === 3,
    `HTTP ${trPrizePatch.status}`,
  );

  await organizer.post(`/events/${trEvent.body.id}/judging/rubrics`, {
    name: "Main Rubric",
    trackId: null,
    scaleMin: 1,
    scaleMax: 5,
    criteria: [{ name: "Quality", description: "", weight: 1 }],
  });
  const trP1 = makeClient();
  await trP1.login("participant1@hackpulse.local");
  await trP1.post(`/events/${trEvent.body.id}/teams`, { name: "Track Results Team 1" });
  const trP2 = makeClient();
  await trP2.login("participant2@hackpulse.local");
  await trP2.post(`/events/${trEvent.body.id}/teams`, { name: "Track Results Team 2" });
  const trP3 = makeClient();
  await trP3.login("participant4@hackpulse.local");
  await trP3.post(`/events/${trEvent.body.id}/teams`, { name: "Track Results Team 3" });
  await clearRace();
  await organizer.patch(`/events/${trEvent.body.id}`, {
    registrationCloseAt: new Date().toISOString(),
    submissionOpenAt: new Date().toISOString(),
  });
  await clearRace();
  async function trSubmit(client, trackId, name) {
    const sub = await client.post(`/events/${trEvent.body.id}/submissions`, { trackId, name });
    await client.post(`/submissions/${sub.body.id}/submit`);
    return sub.body.id;
  }
  // Two submissions in Track A (scored 5 and 3, so B outranks A within the
  // track), one in Track B (scored 4 -- higher raw score than either
  // Track A entry, but that must not affect Track A's own ranking).
  const trSubA1 = await trSubmit(trP1, trTrackA.body.id, "Track A Entry 1");
  const trSubA2 = await trSubmit(trP2, trTrackA.body.id, "Track A Entry 2");
  const trSubB1 = await trSubmit(trP3, trTrackB.body.id, "Track B Entry 1");

  await clearRace();
  await organizer.patch(`/events/${trEvent.body.id}`, {
    submissionCloseAt: new Date().toISOString(),
    judgingOpenAt: new Date().toISOString(),
  });
  await clearRace();
  const trSelfJudge = await organizer.post(`/events/${trEvent.body.id}/judges/self`, {
    trackIds: [trTrackA.body.id, trTrackB.body.id],
  });
  const trMe = await organizer.get("/users/me");
  const trAssign = await organizer.post(`/events/${trEvent.body.id}/judging/assignments`, {
    strategy: "manual",
    submissionIds: [trSubA1, trSubA2, trSubB1],
    judgeUserIds: [trMe.body?.id],
  });
  record(
    "T3",
    "Track results setup: self-judge and assign",
    trSelfJudge.status === 201 && trAssign.status === 201 && trAssign.body?.created?.length === 3,
    `selfJudge=${trSelfJudge.status}, assign=${trAssign.status}, ${JSON.stringify(trAssign.body)}`,
  );
  const trQueue = await organizer.get(`/events/${trEvent.body.id}/judging/queue`);
  const trRubric = await organizer.get(`/events/${trEvent.body.id}/judging/rubrics`);
  const trCriterionId = trRubric.body?.[0]?.criteria?.[0]?.id;
  const trScoreBySub = { [trSubA1]: 5, [trSubA2]: 3, [trSubB1]: 4 };
  for (const entry of trQueue.body ?? []) {
    const value = trScoreBySub[entry.submission?.id];
    await organizer.put(`/judging/scores/${entry.assignment.id}`, {
      criterionScores: [{ rubricCriterionId: trCriterionId, value }],
    });
    await organizer.post(`/judging/scores/${entry.assignment.id}/submit`);
  }
  await clearRace();
  await organizer.patch(`/events/${trEvent.body.id}`, { judgingCloseAt: new Date().toISOString() });
  await clearRace();
  const trPublish = await organizer.post(`/events/${trEvent.body.id}/results/publish`);
  record(
    "T3",
    "Track results setup: publish",
    trPublish.status === 200 || trPublish.status === 201,
    `HTTP ${trPublish.status}, ${JSON.stringify(trPublish.body)}`,
  );

  const trResults = await organizer.get(`/events/${trEvent.body.id}/results`);
  const trRubricResult = trResults.body?.rubricResults?.[0];
  const trOverall = trRubricResult?.rankings ?? [];
  const trTrackAResult = trRubricResult?.trackRankings?.find((t) => t.trackId === trTrackA.body.id);
  const trTrackBResult = trRubricResult?.trackRankings?.find((t) => t.trackId === trTrackB.body.id);
  record(
    "T3",
    "Overall ranking puts the highest raw score (Track B entry, 4) above the lower Track A entry (3)",
    trOverall.find((r) => r.submissionId === trSubB1)?.rank <
      trOverall.find((r) => r.submissionId === trSubA2)?.rank,
    `overall=${JSON.stringify(trOverall)}`,
  );
  record(
    "T3",
    "Track A's own ranking has exactly its 2 entries, correctly ordered by score (A1 beats A2), with Track B's entry excluded",
    trTrackAResult?.rankings?.length === 2 &&
      trTrackAResult.rankings.find((r) => r.submissionId === trSubA1)?.rank === 1 &&
      trTrackAResult.rankings.find((r) => r.submissionId === trSubA2)?.rank === 2,
    `trackA=${JSON.stringify(trTrackAResult)}`,
  );
  record(
    "T3",
    "Track B's ranking contains only Track B's own submission",
    trTrackBResult?.rankings?.length === 1 && trTrackBResult.rankings[0]?.submissionId === trSubB1,
    `trackB=${JSON.stringify(trTrackBResult)}`,
  );

  // Regression for a real bug, reported live ("only the submission id is
  // showing up... no one will be able to make out what this even means"):
  // every ranking row used to carry submissionId alone. Checked here
  // (overall + track-wise, and further below for pairwise + vote tally)
  // since ResultsService.assemble's submissionInfoMap join is the one
  // shared enrichment point for all four.
  const trOverallRow = trOverall.find((r) => r.submissionId === trSubA1);
  record(
    "T3",
    "Overall rubric ranking rows carry submissionName and teamName, not just an id",
    trOverallRow?.submissionName === "Track A Entry 1" &&
      typeof trOverallRow?.teamName === "string" &&
      trOverallRow.teamName.length > 0,
    `row=${JSON.stringify(trOverallRow)}`,
  );
  const trTrackRow = trTrackAResult?.rankings?.find((r) => r.submissionId === trSubA1);
  record(
    "T3",
    "Track-wise rubric ranking rows carry the same fields",
    trTrackRow?.submissionName === "Track A Entry 1" && typeof trTrackRow?.teamName === "string",
    `row=${JSON.stringify(trTrackRow)}`,
  );

  // --- T4: Webhooks, certificates, judge record, widget, bulk archive -------
  const webhook = await organizer.post(`/events/${eventId}/webhooks`, {
    targetUrl: "https://example.com/webhook-sink",
    subscribedEvents: ["submission.received"],
  });
  record(
    "T4",
    "Webhook registration (signed payload secret returned)",
    webhook.status < 300 && !!webhook.body?.secret,
    `HTTP ${webhook.status}`,
  );

  const certGen = await organizer.post(`/events/${eventId}/certificates/generate`, {
    type: "participation",
    recipientIds: [
      participant1 ? (await organizer.get(`/events/${eventId}`)).body?.ownerUserId : null,
    ].filter(Boolean),
  });
  record("T4", "Certificate generation queued", certGen.status < 300, `HTTP ${certGen.status}`);

  const widget = await fetch(`${BASE}/events/${eventId}/gallery/widget?theme=dark`);
  const widgetBody = await widget.text();
  record(
    "T4",
    "Embeddable gallery widget (standalone HTML, no auth)",
    widget.status === 200 && widgetBody.includes("<html"),
    `HTTP ${widget.status}`,
  );

  // Requested explicitly ("make sure the gallery widget is fully
  // functional in all settings"), found live while checking it: a
  // still-draft event's gallery/widget only ever checked
  // galleryVisibility, never whether the event itself was visible at all
  // (EventsService.findOne's own rule). An organizer setting
  // galleryVisibility to "open" ahead of launch -- reasonable prep --
  // would leak a draft event's existence and submissions to anyone who
  // guessed the eventId, via either endpoint.
  const draftWidgetEvent = await organizer.post("/events", {
    name: "Draft Widget Test",
    slug: `${slug}-draft-widget`,
    timezone: "UTC",
  });
  const draftWidgetId = draftWidgetEvent.body?.id;
  await organizer.patch(`/events/${draftWidgetId}`, { galleryVisibility: "open" });
  const draftGallery = await participant1.get(`/events/${draftWidgetId}/gallery`);
  record(
    "T4",
    "Draft event's gallery 404s for a non-role viewer even with galleryVisibility=open",
    draftGallery.status === 404,
    `HTTP ${draftGallery.status}`,
  );
  const draftWidget = await fetch(`${BASE}/events/${draftWidgetId}/gallery/widget`);
  const draftWidgetBody = await draftWidget.text();
  record(
    "T4",
    "Draft event's widget renders the 'unavailable' HTML, not real data",
    draftWidget.status === 200 && draftWidgetBody.includes("not public"),
    `HTTP ${draftWidget.status}`,
  );

  const archiveExport = await organizer.get(`/events/${eventId}/export/archive`);
  record(
    "T4",
    "Bulk archive export",
    archiveExport.status === 200 && Array.isArray(archiveExport.body?.tracks),
  );
  if (archiveExport.status === 200) {
    const archiveImport = await organizer.post("/import/archive", archiveExport.body);
    record(
      "T4",
      "Bulk archive import (round trip, independent copy)",
      archiveImport.status < 300 && archiveImport.body?.event?.id !== eventId,
      `HTTP ${archiveImport.status}`,
    );
  } else {
    record(
      "T4",
      "Bulk archive import (round trip, independent copy)",
      false,
      "skipped, export failed",
    );
  }

  // --- T4: per-resource import/export, CSV and JSON (FR-BULK-01/FR-EXP-01) --
  // Requested explicitly: both formats should support the same
  // functionality for per-resource operations (unlike the full archive
  // above, which stays JSON-only — a relational graph doesn't have an
  // equally simple CSV form). Same "teams" resource, one via each format,
  // proving they're genuinely equivalent, not just individually working.
  const bulkCsvImport = await organizer.post(`/events/${eventId}/import/teams`, {
    csv: "name,ownerEmail\nBulk CSV Team,participant9@hackpulse.local",
  });
  record(
    "T4",
    "Per-resource CSV import (teams)",
    bulkCsvImport.status < 300 && bulkCsvImport.body?.succeeded === 1,
    `HTTP ${bulkCsvImport.status}, ${JSON.stringify(bulkCsvImport.body)}`,
  );
  const bulkJsonImport = await organizer.post(`/events/${eventId}/import/teams`, {
    json: [{ name: "Bulk JSON Team", ownerEmail: "judge9@hackpulse.local" }],
  });
  record(
    "T4",
    "Per-resource JSON import (teams) — same endpoint, a json field instead of csv",
    bulkJsonImport.status < 300 && bulkJsonImport.body?.succeeded === 1,
    `HTTP ${bulkJsonImport.status}, ${JSON.stringify(bulkJsonImport.body)}`,
  );
  const bulkNeitherImport = await organizer.post(`/events/${eventId}/import/teams`, {});
  record(
    "T4",
    "Per-resource import rejects a body with neither csv nor json",
    bulkNeitherImport.status === 400,
    `HTTP ${bulkNeitherImport.status}`,
  );

  // Requested explicitly: bulk import via CSV or JSON must reject
  // duplicate entries the same way the live UI already does -- one person
  // in at most one team, one person can't own two teams, one team can't
  // have two submissions in the same track. judge9 already owns "Bulk
  // JSON Team" (bulkJsonImport just above) — reusing that account proves
  // the one-team-per-person rule holds across separate import calls, not
  // just within a single file.
  const secondTeamSameOwner = await organizer.post(`/events/${eventId}/import/teams`, {
    json: [{ name: "Second Team Same Owner", ownerEmail: "judge9@hackpulse.local" }],
  });
  record(
    "T4",
    "Bulk import: a person who already owns a team can't own a second one (across separate import calls)",
    secondTeamSameOwner.body?.failed === 1,
    JSON.stringify(secondTeamSameOwner.body),
  );
  const sameOwnerTwoRows = await organizer.post(`/events/${eventId}/import/teams`, {
    json: [
      { name: "Row A Team", ownerEmail: "judge10@hackpulse.local" },
      { name: "Row B Team", ownerEmail: "judge10@hackpulse.local" },
    ],
  });
  record(
    "T4",
    "Bulk import: same owner in 2 rows of the SAME file — 1 succeeds, 1 fails",
    sameOwnerTwoRows.body?.succeeded === 1 && sameOwnerTwoRows.body?.failed === 1,
    JSON.stringify(sameOwnerTwoRows.body),
  );
  const dupNameWhitespace = await organizer.post(`/events/${eventId}/import/teams`, {
    json: [{ name: "  Bulk JSON Team  ", ownerEmail: "judge8@hackpulse.local" }],
  });
  record(
    "T4",
    "Bulk import: whitespace-padded duplicate team name still caught (JSON now trims like CSV does)",
    dupNameWhitespace.body?.failed === 1,
    JSON.stringify(dupNameWhitespace.body),
  );

  const bulkCsvExport = await organizer.get(`/events/${eventId}/export/teams.csv`);
  record(
    "T4",
    "Per-resource CSV export (teams)",
    bulkCsvExport.status === 200 &&
      typeof bulkCsvExport.body === "string" &&
      bulkCsvExport.body.includes("Bulk CSV Team"),
    `HTTP ${bulkCsvExport.status}`,
  );
  const bulkJsonExport = await organizer.get(`/events/${eventId}/export/teams.json`);
  record(
    "T4",
    "Per-resource JSON export (teams) — same rows, .json instead of .csv",
    bulkJsonExport.status === 200 &&
      Array.isArray(bulkJsonExport.body) &&
      bulkJsonExport.body.some((t) => t.name === "Bulk CSV Team"),
    `HTTP ${bulkJsonExport.status}, ${JSON.stringify(bulkJsonExport.body)}`,
  );

  // --- T5: two-mode event lifecycle state machine (FR-EVT-06) ---------------
  // Folded in from a standalone scratch script that proved this out 22/22
  // live before this suite's own automatic-mode call sites existed. Covers
  // both modes' full rule set: all-or-none + future-date creation checks,
  // mode-lock in both directions, in-mode date edits, the one-time
  // automatic "make public" step, manual mode's status-gated actions and
  // backward-transition blocking once real data exists, the
  // publish-must-use-the-dedicated-endpoint rule in both modes, and the
  // archive precondition/terminal state.
  const lifecycleP1 = makeClient();
  const lifecycleP2 = makeClient();
  const lifecycleJudge = makeClient();
  await lifecycleP1.login("participant5@hackpulse.local");
  await lifecycleP2.login("participant10@hackpulse.local");
  await lifecycleJudge.login("judge5@hackpulse.local");

  const mixedDates = await organizer.post("/events", {
    name: "Mixed Dates",
    slug: `${slug}-mixed-dates`,
    timezone: "UTC",
    registrationOpenAt: isoDaysFromNow(1),
  });
  record(
    "T5",
    "Create rejects a mix of set/unset lifecycle dates",
    mixedDates.status === 400,
    `HTTP ${mixedDates.status}`,
  );

  const notFuture = await organizer.post("/events", {
    name: "Not Future",
    slug: `${slug}-not-future`,
    timezone: "UTC",
    registrationOpenAt: isoDaysAgo(1),
    registrationCloseAt: isoDaysFromNow(1),
    submissionOpenAt: isoDaysFromNow(1),
    submissionCloseAt: isoDaysFromNow(2),
    judgingOpenAt: isoDaysFromNow(3),
    judgingCloseAt: isoDaysFromNow(4),
  });
  record(
    "T5",
    "Create rejects registrationOpenAt in the past (automatic mode)",
    notFuture.status === 400,
    `HTTP ${notFuture.status}`,
  );

  // Found live: this specific pair wasn't checked at all -- an event
  // could be created (and updated) with submissionOpenAt before
  // registrationCloseAt (even before registrationOpenAt) despite every
  // other adjacent pair in the chain being validated.
  const outOfOrder = await organizer.post("/events", {
    name: "Out Of Order",
    slug: `${slug}-out-of-order`,
    timezone: "UTC",
    registrationOpenAt: isoDaysFromNow(1),
    registrationCloseAt: isoDaysFromNow(7),
    submissionOpenAt: isoDaysFromNow(2), // before registrationCloseAt
    submissionCloseAt: isoDaysFromNow(3),
    judgingOpenAt: isoDaysFromNow(4),
    judgingCloseAt: isoDaysFromNow(5),
  });
  record(
    "T5",
    "Create rejects submissionOpenAt before registrationCloseAt",
    outOfOrder.status === 400,
    `HTTP ${outOfOrder.status}, ${JSON.stringify(outOfOrder.body)}`,
  );

  const autoLifecycle = await organizer.post("/events", {
    name: "Auto Lifecycle Test",
    slug: `${slug}-auto-lifecycle`,
    timezone: "UTC",
    registrationOpenAt: isoSecondsFromNow(2),
    registrationCloseAt: isoSecondsFromNow(3),
    submissionOpenAt: isoDaysFromNow(1),
    submissionCloseAt: isoDaysFromNow(2),
    judgingOpenAt: isoDaysFromNow(2),
    judgingCloseAt: isoDaysFromNow(3),
  });
  record(
    "T5",
    "Create automatic-mode event succeeds, always starts as draft",
    autoLifecycle.status === 201 && autoLifecycle.body?.status === "draft",
    `HTTP ${autoLifecycle.status}, status=${autoLifecycle.body?.status}`,
  );
  const autoLifecycleId = autoLifecycle.body?.id;

  const directPublishAuto = await organizer.patch(`/events/${autoLifecycleId}`, {
    status: "results_published",
  });
  record(
    "T5",
    "Direct status set to results_published rejected (automatic mode)",
    directPublishAuto.status === 409 &&
      directPublishAuto.body?.error?.code === "USE_PUBLISH_ENDPOINT",
    `HTTP ${directPublishAuto.status}`,
  );

  const flipToManual = await organizer.patch(`/events/${autoLifecycleId}`, {
    registrationOpenAt: null,
  });
  record(
    "T5",
    "Automatic mode can't flip to manual (null a lifecycle date)",
    flipToManual.status === 409 && flipToManual.body?.error?.code === "LIFECYCLE_MODE_LOCKED",
    `HTTP ${flipToManual.status}`,
  );

  const extendJudging = await organizer.patch(`/events/${autoLifecycleId}`, {
    judgingCloseAt: isoDaysFromNow(10),
  });
  record(
    "T5",
    "Individual date adjustment within automatic mode succeeds",
    extendJudging.status === 200,
    `HTTP ${extendJudging.status}`,
  );

  const reorderUpdate = await organizer.patch(`/events/${autoLifecycleId}`, {
    submissionOpenAt: isoDaysAgo(1),
  });
  record(
    "T5",
    "Update rejects moving submissionOpenAt before registrationCloseAt",
    reorderUpdate.status === 400,
    `HTTP ${reorderUpdate.status}, ${JSON.stringify(reorderUpdate.body)}`,
  );

  const makeAutoPublic = await organizer.patch(`/events/${autoLifecycleId}`, {
    status: "registration_open",
  });
  record(
    "T5",
    "Automatic mode: make public (draft -> registration_open) succeeds",
    makeAutoPublic.status === 200 && makeAutoPublic.body?.status === "registration_open",
    `HTTP ${makeAutoPublic.status}, status=${makeAutoPublic.body?.status}`,
  );

  const setAfterPublic = await organizer.patch(`/events/${autoLifecycleId}`, {
    status: "judging",
  });
  record(
    "T5",
    "Automatic mode: direct status set rejected once already public",
    setAfterPublic.status === 409 &&
      setAfterPublic.body?.error?.code === "AUTOMATIC_MODE_STATUS_LOCKED",
    `HTTP ${setAfterPublic.status}`,
  );

  // autoLifecycle was created with registrationOpenAt/CloseAt only a
  // couple seconds out (isoSecondsFromNow) so this block can prove the
  // past-date lock without a day-scale wait — make sure they've actually
  // passed regardless of how fast the calls above ran.
  await new Promise((r) => setTimeout(r, 2500));
  const changePastDate = await organizer.patch(`/events/${autoLifecycleId}`, {
    registrationOpenAt: isoDaysFromNow(1),
  });
  record(
    "T5",
    "Automatic mode: a date already in the past can't be changed",
    changePastDate.status === 409 && changePastDate.body?.error?.code === "LIFECYCLE_DATE_LOCKED",
    `HTTP ${changePastDate.status}, ${JSON.stringify(changePastDate.body)}`,
  );
  const changeFutureDate = await organizer.patch(`/events/${autoLifecycleId}`, {
    judgingCloseAt: isoDaysFromNow(11),
  });
  record(
    "T5",
    "Automatic mode: a date still in the future stays editable",
    changeFutureDate.status === 200,
    `HTTP ${changeFutureDate.status}`,
  );

  // Requested explicitly: remove the organizer dashboard's "Make public"
  // button for automatic mode, since the event is supposed to go public
  // on its own once registrationOpenAt passes -- which only actually
  // worked for computed displayStatus, never for real visibility (the
  // events list / findOne / gallery / search all checked the *stored*
  // status column, permanently "draft" until someone clicked that
  // button). isEventVisible/isVisibleCondition (events.service.ts) fix
  // this: an automatic-mode event with a past registrationOpenAt is now
  // visible even while status is still literally "draft" in the DB.
  const autoVisEvent = await organizer.post("/events", {
    name: "Auto Visibility Test",
    slug: `${slug}-auto-visibility`,
    timezone: "UTC",
    registrationOpenAt: isoSecondsFromNow(2),
    registrationCloseAt: isoSecondsFromNow(3),
    submissionOpenAt: isoDaysFromNow(1),
    submissionCloseAt: isoDaysFromNow(2),
    judgingOpenAt: isoDaysFromNow(2),
    judgingCloseAt: isoDaysFromNow(3),
  });
  const autoVisId = autoVisEvent.body?.id;
  const visBefore = await lifecycleP1.get("/events?phase=active");
  record(
    "T5",
    "Automatic mode, still draft, registrationOpenAt in the future: invisible to a non-role viewer",
    visBefore.body?.items?.some((e) => e.id === autoVisId) !== true,
    `HTTP ${visBefore.status}`,
  );
  const findOneBeforeVis = await lifecycleP1.get(`/events/${autoVisId}`);
  record(
    "T5",
    "...and findOne 404s for that same non-role viewer",
    findOneBeforeVis.status === 404,
    `HTTP ${findOneBeforeVis.status}`,
  );
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const visAfter = await lifecycleP1.get("/events?phase=active");
  record(
    "T5",
    "Same event, status still literally 'draft', once registrationOpenAt has passed: now visible with no organizer action",
    visAfter.body?.items?.some((e) => e.id === autoVisId) === true,
    `HTTP ${visAfter.status}`,
  );
  const findOneAfterVis = await lifecycleP1.get(`/events/${autoVisId}`);
  record(
    "T5",
    "...and findOne now succeeds too",
    findOneAfterVis.status === 200,
    `HTTP ${findOneAfterVis.status}`,
  );

  const manualLifecycle = await organizer.post("/events", {
    name: "Manual Lifecycle Test",
    slug: `${slug}-manual-lifecycle`,
    timezone: "UTC",
  });
  record(
    "T5",
    "Create manual-mode event succeeds, starts as draft with null dates",
    manualLifecycle.status === 201 &&
      manualLifecycle.body?.status === "draft" &&
      manualLifecycle.body?.registrationOpenAt === null,
    `HTTP ${manualLifecycle.status}, status=${manualLifecycle.body?.status}`,
  );
  const manualId = manualLifecycle.body?.id;

  const flipToAuto = await organizer.patch(`/events/${manualId}`, {
    registrationOpenAt: isoDaysFromNow(1),
  });
  record(
    "T5",
    "Manual mode can't flip to automatic (set a lifecycle date)",
    flipToAuto.status === 409 && flipToAuto.body?.error?.code === "LIFECYCLE_MODE_LOCKED",
    `HTTP ${flipToAuto.status}`,
  );

  // Requested explicitly: an organizer can only move manual-mode status
  // one step forward at a time (draft -> registration_open ->
  // submissions_open -> judging) -- not skip ahead, from the UI or a
  // direct API call. Checked here at status=draft, the earliest point
  // where a skip-ahead is possible.
  const skipToJudging = await organizer.patch(`/events/${manualId}`, { status: "judging" });
  record(
    "T5",
    "Manual mode: draft -> judging (skipping two steps) rejected",
    skipToJudging.status === 409 && skipToJudging.body?.error?.code === "STATUS_MUST_BE_SEQUENTIAL",
    `HTTP ${skipToJudging.status}, ${JSON.stringify(skipToJudging.body)}`,
  );
  const skipToSubmissions = await organizer.patch(`/events/${manualId}`, {
    status: "submissions_open",
  });
  record(
    "T5",
    "Manual mode: draft -> submissions_open (skipping one step) also rejected",
    skipToSubmissions.status === 409 &&
      skipToSubmissions.body?.error?.code === "STATUS_MUST_BE_SEQUENTIAL",
    `HTTP ${skipToSubmissions.status}`,
  );

  const manualTrack = await organizer.post(`/events/${manualId}/tracks`, {
    name: "General",
    description: "",
  });
  const manualTrackId = manualTrack.body?.id;

  const earlyManualTeam = await lifecycleP1.post(`/events/${manualId}/teams`, {
    name: "Early Team",
  });
  record(
    "T5",
    "Manual mode: team formation blocked before status=registration_open",
    earlyManualTeam.status === 409,
    `HTTP ${earlyManualTeam.status}`,
  );

  await organizer.patch(`/events/${manualId}`, { status: "registration_open" });
  const manualTeam = await lifecycleP1.post(`/events/${manualId}/teams`, {
    name: "Manual Team",
  });
  record(
    "T5",
    "Manual mode: team formation succeeds once status=registration_open",
    manualTeam.status === 201,
    `HTTP ${manualTeam.status}`,
  );
  await lifecycleP2.post("/teams/join", { inviteCode: manualTeam.body?.inviteCode });

  const earlyManualSub = await lifecycleP1.post(`/events/${manualId}/submissions`, {
    trackId: manualTrackId,
    name: "Too Early",
  });
  record(
    "T5",
    "Manual mode: submission blocked before status=submissions_open",
    earlyManualSub.status === 409,
    `HTTP ${earlyManualSub.status}`,
  );

  // Nothing real exists yet at this point, so reverting is still allowed —
  // the block below is what proves reverting stops being allowed once real
  // data shows up.
  const revertEmpty = await organizer.patch(`/events/${manualId}`, { status: "draft" });
  record(
    "T5",
    "Manual mode: can revert registration_open -> draft when nothing exists yet",
    revertEmpty.status === 200,
    `HTTP ${revertEmpty.status}`,
  );
  await organizer.patch(`/events/${manualId}`, { status: "registration_open" });
  await organizer.patch(`/events/${manualId}`, { status: "submissions_open" });

  // Regression for two real bugs, found in sequence. First: manual-mode
  // events have submissionCloseAt = null, and the events-list phase
  // filter used to do `submissionCloseAt + interval > now()`, which is
  // NULL (not true/false) for a null timestamp, so a WHERE clause
  // silently dropped every manual-mode event from both "active" and
  // "past" regardless of its actual status. Second, once that was fixed
  // by falling back to a status-list check for manual mode, an event
  // reaching judging/results_published was still being called "past" on
  // its own -- requested explicitly that "past" only ever means archived,
  // never a side effect of status or the clock, in either lifecycle mode.
  // The filter is now purely `status = 'archived'` for past, regardless
  // of mode (see the "still active after publish" checks further below).
  const manualActiveList = await lifecycleP1.get("/events?phase=active");
  const manualPastListWhileActive = await lifecycleP1.get("/events?phase=past");
  record(
    "T5",
    "Manual mode: event with status=submissions_open appears in phase=active",
    manualActiveList.body?.items?.some((e) => e.id === manualId) === true,
    `HTTP ${manualActiveList.status}`,
  );
  record(
    "T5",
    "Manual mode: event with status=submissions_open does NOT appear in phase=past",
    manualPastListWhileActive.body?.items?.some((e) => e.id === manualId) !== true,
    `HTTP ${manualPastListWhileActive.status}`,
  );

  const manualSub = await lifecycleP1.post(`/events/${manualId}/submissions`, {
    trackId: manualTrackId,
    name: "Manual Project",
  });
  record(
    "T5",
    "Manual mode: submission creation succeeds once status=submissions_open",
    manualSub.status === 201,
    `HTTP ${manualSub.status}`,
  );
  await lifecycleP1.post(`/submissions/${manualSub.body?.id}/submit`);

  const revertBlockedBySubmission = await organizer.patch(`/events/${manualId}`, {
    status: "registration_open",
  });
  record(
    "T5",
    "Manual mode: revert to registration_open blocked once a submission exists",
    revertBlockedBySubmission.status === 409 &&
      revertBlockedBySubmission.body?.error?.code === "SUBMISSIONS_EXIST",
    `HTTP ${revertBlockedBySubmission.status}`,
  );

  // Judge invited and accepted *before* the window-gate check below, so
  // that check fails for the reason it's meant to test (submissions still
  // open) rather than for an unrelated "judgeUserIds is empty" validation
  // error that would fire first if a real judge id weren't available yet.
  const manualJudgeInvite = await organizer.post(`/events/${manualId}/judges`, {
    email: "judge5@hackpulse.local",
    trackIds: [manualTrackId],
  });
  const manualInvites = await organizer.get(`/events/${manualId}/judges`);
  const manualInvite = manualInvites.body?.find((x) => x.email === "judge5@hackpulse.local");
  if (manualInvite) {
    await lifecycleJudge.post(`/events/${manualId}/judge-invites/${manualInvite.inviteId}/accept`);
  }

  const earlyManualAssign = await organizer.post(`/events/${manualId}/judging/assignments`, {
    strategy: "manual",
    submissionIds: [manualSub.body?.id],
    judgeUserIds: [manualInvite?.userId],
  });
  record(
    "T5",
    "Manual mode: assignment blocked before status=judging",
    earlyManualAssign.status === 409 &&
      earlyManualAssign.body?.error?.code === "JUDGING_NOT_STARTED",
    `HTTP ${earlyManualAssign.status}, ${JSON.stringify(earlyManualAssign.body)}`,
  );

  await organizer.patch(`/events/${manualId}`, { status: "judging" });
  const manualRubric = await organizer.post(`/events/${manualId}/judging/rubrics`, {
    name: "Main",
    trackId: null,
    scaleMin: 1,
    scaleMax: 5,
    criteria: [{ name: "Overall", description: "", weight: 1 }],
  });
  const manualAssign = await organizer.post(`/events/${manualId}/judging/assignments`, {
    strategy: "manual",
    submissionIds: [manualSub.body?.id],
    judgeUserIds: [manualInvite?.userId],
  });
  record(
    "T5",
    "Manual mode: assignment succeeds once status=judging",
    manualAssign.status === 201,
    `HTTP ${manualAssign.status}, ${JSON.stringify(manualAssign.body)}, invite=${JSON.stringify(manualJudgeInvite.status)}`,
  );

  const manualQueue = await lifecycleJudge.get(`/events/${manualId}/judging/queue`);
  const manualEntry = manualQueue.body?.[0];
  if (manualEntry) {
    const manualScoreSave = await lifecycleJudge.put(
      `/judging/scores/${manualEntry.assignment.id}`,
      {
        criterionScores: [{ rubricCriterionId: manualRubric.body?.criteria?.[0]?.id, value: 4 }],
      },
    );
    record(
      "T5",
      "Manual mode: score save succeeds once status=judging",
      manualScoreSave.status === 200,
      `HTTP ${manualScoreSave.status}`,
    );
    await lifecycleJudge.post(`/judging/scores/${manualEntry.assignment.id}/submit`);
  } else {
    record("T5", "Manual mode: score save succeeds once status=judging", false, "no queue entry");
  }

  const revertBlockedByJudging = await organizer.patch(`/events/${manualId}`, {
    status: "submissions_open",
  });
  record(
    "T5",
    "Manual mode: revert to submissions_open blocked once judging has started",
    revertBlockedByJudging.status === 409 &&
      revertBlockedByJudging.body?.error?.code === "JUDGING_STARTED",
    `HTTP ${revertBlockedByJudging.status}`,
  );

  const directPublishManual = await organizer.patch(`/events/${manualId}`, {
    status: "results_published",
  });
  record(
    "T5",
    "Direct status set to results_published rejected (manual mode)",
    directPublishManual.status === 409 &&
      directPublishManual.body?.error?.code === "USE_PUBLISH_ENDPOINT",
    `HTTP ${directPublishManual.status}`,
  );

  // Requested explicitly: an event reaching judging shouldn't be "past"
  // on its own -- only an organizer explicitly archiving it should move
  // it there. Checked here (status=judging, pre-publish) since this is
  // the same lifecycle point the old MANUAL_PAST_STATUSES list used to
  // wrongly classify as past.
  const manualActiveWhileJudging = await lifecycleP1.get("/events?phase=active");
  const manualPastWhileJudging = await lifecycleP1.get("/events?phase=past");
  record(
    "T5",
    "Manual mode: event at status=judging (unpublished) still appears in phase=active",
    manualActiveWhileJudging.body?.items?.some((e) => e.id === manualId) === true,
    `HTTP ${manualActiveWhileJudging.status}`,
  );
  record(
    "T5",
    "Manual mode: event at status=judging does NOT appear in phase=past",
    manualPastWhileJudging.body?.items?.some((e) => e.id === manualId) !== true,
    `HTTP ${manualPastWhileJudging.status}`,
  );

  const manualPublish = await organizer.post(`/events/${manualId}/results/publish`);
  record(
    "T5",
    "Manual mode: publish succeeds via the dedicated endpoint once status=judging and everyone's judged",
    manualPublish.status === 200 || manualPublish.status === 201,
    `HTTP ${manualPublish.status}, ${JSON.stringify(manualPublish.body)}`,
  );

  // Same rule, one step further: results_published still isn't archived,
  // so it must still be "active" too -- this is the crux of the second
  // bug (an event was moving to "past" the moment it was judged/published,
  // with no organizer action at all).
  const manualActiveWhilePublished = await lifecycleP1.get("/events?phase=active");
  const manualPastWhilePublished = await lifecycleP1.get("/events?phase=past");
  record(
    "T5",
    "Manual mode: event at status=results_published (not yet archived) still appears in phase=active",
    manualActiveWhilePublished.body?.items?.some((e) => e.id === manualId) === true,
    `HTTP ${manualActiveWhilePublished.status}`,
  );
  record(
    "T5",
    "Manual mode: event at status=results_published does NOT appear in phase=past",
    manualPastWhilePublished.body?.items?.some((e) => e.id === manualId) !== true,
    `HTTP ${manualPastWhilePublished.status}`,
  );

  const manualArchive = await organizer.patch(`/events/${manualId}`, { status: "archived" });
  record(
    "T5",
    "Archive succeeds once results_published",
    manualArchive.status === 200 && manualArchive.body?.status === "archived",
    `HTTP ${manualArchive.status}`,
  );

  const afterArchive = await organizer.patch(`/events/${manualId}`, { status: "draft" });
  record(
    "T5",
    "Status change rejected once archived (terminal state)",
    afterArchive.status === 409 && afterArchive.body?.error?.code === "EVENT_ARCHIVED",
    `HTTP ${afterArchive.status}`,
  );

  const manualPastListWhileArchived = await lifecycleP1.get("/events?phase=past");
  const manualActiveListWhileArchived = await lifecycleP1.get("/events?phase=active");
  record(
    "T5",
    "Manual mode: archived event appears in phase=past",
    manualPastListWhileArchived.body?.items?.some((e) => e.id === manualId) === true,
    `HTTP ${manualPastListWhileArchived.status}`,
  );
  record(
    "T5",
    "Manual mode: archived event does NOT appear in phase=active",
    manualActiveListWhileArchived.body?.items?.some((e) => e.id === manualId) !== true,
    `HTTP ${manualActiveListWhileArchived.status}`,
  );

  // --- Bonus: pairwise mode ---------------------------------------------------
  // Generous, comfortable windows at creation — found live, a short window
  // sized to "how long setup should take" is fragile in practice (one
  // client hitting the sign-in rate limit alone burns an 8s retry wait in
  // the client's own login() backoff, blowing past any reasonable guess).
  // Instead, both windows get PATCHed to "now" in one atomic call right
  // before the first judging action, once every submission below is
  // already safely in — see that PATCH further down.
  const pairwiseEvent = await createAutomaticEvent(organizer, {
    slug: `${slug}-pairwise`,
    name: "Pairwise Test Event",
    timezone: "UTC",
    registrationOpenAt: isoDaysAgo(1),
    // registrationCloseAt <= submissionOpenAt (FR-EVT-06) — both teams
    // below need registration still open, so this starts far in the
    // future and gets pulled to "now" (with submissionOpenAt) once both
    // are formed, right before either submission is created.
    registrationCloseAt: isoDaysFromNow(5),
    submissionOpenAt: isoDaysFromNow(5),
    submissionCloseAt: isoDaysFromNow(6),
    judgingOpenAt: isoDaysFromNow(6),
    judgingCloseAt: isoDaysFromNow(7),
    scoringMode: "pairwise",
  });
  const pwTrack = await organizer.post(`/events/${pairwiseEvent.body.id}/tracks`, {
    name: "General",
    description: "",
  });
  // A second track nobody is scoped to yet — used below to prove
  // TrackScopeGuard specifically, not just "you need a judge role
  // somewhere on this event" (RolesGuard already covers that elsewhere).
  const pwOffLimitsTrack = await organizer.post(`/events/${pairwiseEvent.body.id}/tracks`, {
    name: "Off-Limits",
    description: "",
  });
  // next-pair is @Roles("judge") — an organizer isn't automatically one,
  // so self-judge first (the same "organizer judging their own event" path
  // T2's rubric flow uses judges/self for, just for this event instead).
  await organizer.post(`/events/${pairwiseEvent.body.id}/judges/self`, {
    trackIds: [pwTrack.body.id],
  });
  // Pairwise comparison genuinely needs >= 2 submitted projects to compare
  // (PairwiseService.getNextPair's own validation, not an edge case to
  // route around) — two quick teams/submissions for this, distinct from
  // T1's team above.
  const pwTeamA = await voter.post(`/events/${pairwiseEvent.body.id}/teams`, {
    name: "Pairwise Team A",
  });
  const participant7 = makeClient();
  await participant7.login("participant7@hackpulse.local");
  const pwTeamB = await participant7.post(`/events/${pairwiseEvent.body.id}/teams`, {
    name: "Pairwise Team B",
  });
  // Both teams formed above needed registration open; both submissions
  // below need registrationCloseAt <= submissionOpenAt <= now. Pull both
  // to "now" together, once, same clearRace-guarded pattern as the main
  // event.
  await clearRace();
  await organizer.patch(`/events/${pairwiseEvent.body.id}`, {
    registrationCloseAt: new Date().toISOString(),
    submissionOpenAt: new Date().toISOString(),
  });
  await clearRace();
  const pwSubA = await voter.post(`/events/${pairwiseEvent.body.id}/submissions`, {
    trackId: pwTrack.body.id,
    name: "Pairwise Project A",
  });
  await voter.post(`/submissions/${pwSubA.body.id}/submit`);
  const pwSubB = await participant7.post(`/events/${pairwiseEvent.body.id}/submissions`, {
    trackId: pwTrack.body.id,
    name: "Pairwise Project B",
  });
  await participant7.post(`/submissions/${pwSubB.body.id}/submit`);
  void pwTeamA;
  void pwTeamB;

  // FR-EVT-01/02 judging window — compare() is gated the same as scoring
  // (see assertJudgingWindowOpen). Both submissions are safely in now, so
  // atomically pull both windows back to "now" — no arbitrary wait, no
  // guessing how long setup took; ordering (FR-EVT-02) holds because both
  // move together. clearRace avoids racing FR-EVT-03's
  // submissionCloseAt-vs-submittedAt check (see the main event's identical
  // patch further above for the full explanation — a same-instant "now"
  // isn't reliably after submittedAt on its own).
  await clearRace();
  const pairwiseWindowsPatch = await organizer.patch(`/events/${pairwiseEvent.body.id}`, {
    submissionCloseAt: new Date().toISOString(),
    judgingOpenAt: new Date().toISOString(),
  });
  record(
    "Bonus",
    "Pull pairwiseEvent's submission/judging windows to now",
    pairwiseWindowsPatch.status < 300,
    `HTTP ${pairwiseWindowsPatch.status}, ${JSON.stringify(pairwiseWindowsPatch.body)}`,
  );
  // Same race, opposite direction, as the submission-window patches above:
  // the judging-window check reads real wall-clock "now" against the
  // judgingOpenAt just stored, and firing the request immediately can
  // arrive before the clock has actually moved past it.
  await clearRace();

  const nextPair = await organizer.get(
    `/events/${pairwiseEvent.body.id}/pairwise/next?trackId=${pwTrack.body.id}`,
  );
  record(
    "Bonus",
    "Pairwise mode: next-pair endpoint returns a comparison",
    nextPair.status === 200 && !!nextPair.body?.submissionA && !!nextPair.body?.submissionB,
    `HTTP ${nextPair.status}`,
  );

  if (nextPair.status === 200 && nextPair.body?.submissionA && nextPair.body?.submissionB) {
    const compare = await organizer.post(`/events/${pairwiseEvent.body.id}/pairwise/compare`, {
      trackId: pwTrack.body.id,
      submissionA: nextPair.body.submissionA.id,
      submissionB: nextPair.body.submissionB.id,
      winner: "a",
    });
    record(
      "Bonus",
      "Pairwise mode: comparison recorded",
      compare.status < 300,
      `HTTP ${compare.status}`,
    );

    // Regression for a real bug, reported live: the notifications bell's
    // "you have pending judging work" reminder only ever checked the
    // rubric-mode assignment queue, which pairwise mode never populates
    // (no assignment concept exists there, only track scope) -- a
    // pairwise judge got that reminder never, regardless of real pending
    // work. PairwiseService.getProgressForJudge / GET .../pairwise/progress
    // is the fix: self-scoped, per-track count of pairs this judge hasn't
    // compared even once yet.
    const progress = await organizer.get(`/events/${pairwiseEvent.body.id}/pairwise/progress`);
    const pwTrackProgress = progress.body?.find((r) => r.trackId === pwTrack.body.id);
    record(
      "Bonus",
      "Pairwise mode: judge's own progress endpoint reflects the comparison just cast",
      progress.status === 200 &&
        !!pwTrackProgress &&
        pwTrackProgress.remaining === pwTrackProgress.totalPairs - 1,
      `HTTP ${progress.status}, ${JSON.stringify(progress.body)}`,
    );

    const progressAsStranger = await participant1.get(
      `/events/${pairwiseEvent.body.id}/pairwise/progress`,
    );
    record(
      "Bonus",
      "Pairwise mode: progress endpoint denies a non-judge",
      progressAsStranger.status === 403,
      `HTTP ${progressAsStranger.status}`,
    );

    // Regression for a real bug, reported live ("the judge is stuck in a
    // loop... these comparisons keep repeating, neither does the
    // notification go away"): pwTrack has exactly 2 submissions (1 total
    // pair), already exhausted by the single comparison above. GET .../next
    // used to fall back to re-serving a pair once every pair had been
    // seen -- and since its "least-compared" tiebreak recomputes fresh
    // counts on every call, voting on an already-compared pair again just
    // shifted which pair looked "least compared" next, so it quietly
    // rotated through every pair forever instead of settling on one
    // repeat. Now a clear, distinct signal instead of a fake pair.
    const exhaustedNext = await organizer.get(
      `/events/${pairwiseEvent.body.id}/pairwise/next?trackId=${pwTrack.body.id}`,
    );
    record(
      "Bonus",
      "Pairwise mode: fully-compared track returns ALL_PAIRS_COMPARED, not a fake next pair",
      exhaustedNext.status === 409 && exhaustedNext.body?.error?.code === "ALL_PAIRS_COMPARED",
      `HTTP ${exhaustedNext.status}, ${JSON.stringify(exhaustedNext.body)}`,
    );

    // Defense in depth alongside the above: compare() itself also
    // rejects a repeat of a pair this judge already voted on, not just
    // relying on next() never offering it again.
    const repeatCompare = await organizer.post(
      `/events/${pairwiseEvent.body.id}/pairwise/compare`,
      {
        trackId: pwTrack.body.id,
        submissionA: nextPair.body.submissionA.id,
        submissionB: nextPair.body.submissionB.id,
        winner: "b",
      },
    );
    record(
      "Bonus",
      "Pairwise mode: compare() rejects a repeat of an already-compared pair",
      repeatCompare.status === 409 && repeatCompare.body?.error?.code === "ALREADY_COMPARED",
      `HTTP ${repeatCompare.status}, ${JSON.stringify(repeatCompare.body)}`,
    );

    // Organizer-facing analog of AssignmentsController's "progress" for
    // rubric mode -- reported live ("nothing is shown on judging progress
    // ... either"): that section only ever read judgeAssignments, which
    // pairwise mode never populates, so it silently showed "No
    // assignments yet" for a pairwise event regardless of real progress.
    const orgProgress = await organizer.get(
      `/events/${pairwiseEvent.body.id}/pairwise/organizer-progress`,
    );
    const orgProgressRow = orgProgress.body?.find((r) => r.trackId === pwTrack.body.id);
    record(
      "Bonus",
      "Pairwise mode: organizer-progress shows the fully-compared track as 1/1",
      orgProgress.status === 200 &&
        !!orgProgressRow &&
        orgProgressRow.completed === 1 &&
        orgProgressRow.total === 1,
      `HTTP ${orgProgress.status}, ${JSON.stringify(orgProgressRow)}`,
    );
    const orgProgressAsStranger = await participant1.get(
      `/events/${pairwiseEvent.body.id}/pairwise/organizer-progress`,
    );
    record(
      "Bonus",
      "Pairwise mode: organizer-progress denies a non-organizer",
      orgProgressAsStranger.status === 403,
      `HTTP ${orgProgressAsStranger.status}`,
    );

    // Regression for a real bug, reported live ("only the submission id
    // is showing up... no one will be able to make out what this even
    // means"): pairwise ranking rows used to carry submissionId alone,
    // same root cause as the rubric-mode checks earlier in T3.
    const pwResults = await organizer.get(`/events/${pairwiseEvent.body.id}/results`);
    const pwRankingRow = pwResults.body?.pairwiseResults
      ?.find((p) => p.trackId === pwTrack.body.id)
      ?.rankings?.find((r) => r.submissionId === pwSubA.body.id);
    record(
      "Bonus",
      "Pairwise ranking rows carry submissionName and teamName, not just an id",
      pwRankingRow?.submissionName === "Pairwise Project A" &&
        typeof pwRankingRow?.teamName === "string" &&
        pwRankingRow.teamName.length > 0,
      `row=${JSON.stringify(pwRankingRow)}`,
    );
  } else {
    record("Bonus", "Pairwise mode: comparison recorded", false, "skipped, no pair returned");
  }

  // TrackScopeGuard's actual job: a judge who genuinely holds the judge
  // role on *this event* (so RolesGuard's own check already passes) but
  // is scoped only to the *other* track must still be denied here — a
  // stronger proof than "some rando gets 403" (RolesGuard alone would
  // already cover that case, before TrackScopeGuard ever runs).
  const otherTrackJudge = makeClient();
  await otherTrackJudge.login("judge9@hackpulse.local");
  const otherTrackInvite = await organizer.post(`/events/${pairwiseEvent.body.id}/judges`, {
    email: "judge9@hackpulse.local",
    trackIds: [pwOffLimitsTrack.body.id],
  });
  await otherTrackJudge.post(
    `/events/${pairwiseEvent.body.id}/judge-invites/${otherTrackInvite.body.inviteId}/accept`,
  );
  const deniedNextPair = await otherTrackJudge.get(
    `/events/${pairwiseEvent.body.id}/pairwise/next?trackId=${pwTrack.body.id}`,
  );
  record(
    "Bonus",
    "Pairwise mode: TrackScopeGuard denies a judge scoped to a different track on this same event",
    deniedNextPair.status === 403,
    `HTTP ${deniedNextPair.status}`,
  );

  // --- Bonus: API First — the OpenAPI spec is live, public, and complete -----
  // Not just "the route exists" — checks the actual content, since a spec
  // that serves 200 with an empty document would technically pass a
  // status-code-only check while failing the actual claim.
  const openapi = await fetch(`${BASE}/docs-json`).then((r) =>
    r.json().then((body) => ({ status: r.status, body })),
  );
  const pathCount = Object.keys(openapi.body?.paths ?? {}).length;
  record(
    "Bonus",
    "API First: OpenAPI spec served live with real paths",
    openapi.status === 200 && pathCount >= 50,
    `HTTP ${openapi.status}, ${pathCount} paths`,
  );

  // --- Web app reachability (smoke, not a substitute for the browser rows) ---
  const webRoot = await fetch(WEB).catch(() => null);
  record(
    "smoke",
    "Web app root reachable",
    !!webRoot && webRoot.status === 200,
    webRoot ? `HTTP ${webRoot.status}` : "no response",
  );

  // --- Report -------------------------------------------------------------
  console.log("\n=== Tier-by-tier summary ===");
  const tiers = ["setup", "T1", "T2", "T3", "T4", "T5", "Bonus", "smoke"];
  let totalPass = 0;
  let totalCount = 0;
  for (const tier of tiers) {
    const tierResults = results.filter((r) => r.tier === tier);
    if (tierResults.length === 0) continue;
    const pass = tierResults.filter((r) => r.pass).length;
    totalPass += pass;
    totalCount += tierResults.length;
    console.log(`${tier}: ${pass}/${tierResults.length} passed`);
    for (const r of tierResults.filter((r) => !r.pass)) {
      console.log(`  FAILED: ${r.name}${r.detail ? ` (${r.detail})` : ""}`);
    }
  }
  console.log(`\nTotal: ${totalPass}/${totalCount} checks passed.`);
  console.log(
    "\nThis is a self-built script exercising the same API the UI calls, not the organizers'\n" +
      "published acceptance suite (which does not exist yet as of this writing, see .dogfood.toml).\n" +
      "Rows marked `Browser` in TEST-RUNBOOK.md that have no meaningful API-only equivalent\n" +
      "(pure UI/UX checks like ballot-order persistence across reloads, or the duplicate-\n" +
      "submission panel's rendering) are not included here; see that file for the manual steps.",
  );

  if (totalPass < totalCount) process.exit(1);
}

main().catch((err) => {
  console.error("Acceptance check crashed:", err);
  process.exit(1);
});
