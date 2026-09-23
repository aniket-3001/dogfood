# HackPulse Test Runbook

Every feature in the brief, one row each, with the exact click-path or the exact `curl` call to prove it works. `scripts/acceptance-check.mjs` automates most of the `API only` rows below against a live stack; `acceptance-report.txt` is its last saved run.

## Quickstart

```bash
# from the repo root
docker compose up
```

|             |                                                                                                                                                                                                         |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web app     | `http://localhost:3000`                                                                                                                                                                                 |
| API direct  | `http://localhost:3001/api/v1` (health check: `/health`)                                                                                                                                                |
| Seeded data | 6 events, covering both lifecycle modes, both scoring modes, and every phase from too-early to archived; see [SEED-DATA.md § Events at a glance](SEED-DATA.md#events-at-a-glance) for exactly who's who |

**Seeded accounts**, password `helloworld` for all, 10 per role:

| Role        | Emails                                                            |
| ----------- | ----------------------------------------------------------------- |
| Admin       | `admin1@hackpulse.local` .. `admin10@hackpulse.local`             |
| Organizer   | `organizer1@hackpulse.local` .. `organizer10@hackpulse.local`     |
| Judge       | `judge1@hackpulse.local` .. `judge10@hackpulse.local`             |
| Participant | `participant1@hackpulse.local` .. `participant10@hackpulse.local` |

---

## T1: Core

The required gate: unscored if missed. Auth, roles, events, teams, submissions, the public gallery.

- [ ] **Auth & sessions**: `Browser`
      Register at `/register`, sign out, sign back in at `/login`. Try a wrong password: should fail cleanly, not 500.

- [ ] **Backend-enforced role model**: `Browser`
      Sign in as `organizer@`, `judge1@`, and `alice@` in turn (or three browser profiles at once). Each should see a different action set on the event page: organizer dashboard link, judge queue link, or team/submit links.

- [ ] **Self-judging organizer sees both dashboard links (FR-JASSIGN-01)**: `Browser`
      Organizer dashboard → **Judges** → invite yourself (or use **Assign judges** → self-judge). Back on the event page, both **Organizer dashboard** and **Judging queue** links show, not just one. Found live: `.find()` over the roles list only ever surfaced whichever of the two roles happened to come back first, so one link silently disappeared.

- [ ] **Event creation, two lifecycle modes (FR-EVT-06)**: `Browser`
      As any signed-in user, `/events/new`. Pick **Automatic** (fill in all six registration/submission/judging dates, all required to be in the future; status then tracks them on its own) or **Manual** (leave the dates out; move status by hand from the organizer dashboard). Every event starts hidden (`draft`) regardless of mode. In automatic mode, the organizer dashboard shows only a status badge (no dropdown, no "Make public" button, removed. Requested explicitly: the event becomes publicly visible on its own the moment `registrationOpenAt` passes, with `status` staying `draft` in the DB the whole time; see the next bullet). In manual mode, the dashboard shows the editable status dropdown instead, limited to current status + the one next status forward (plus any backward option, still guarded), `results_published` is excluded either way, since that's set only by the dedicated Publish button. See FR-EVT-06 in REQUIREMENTS.md for the complete rule set; `scripts/acceptance-check.mjs`'s T5 tier automates the whole state machine below.

- [ ] **Automatic mode: an event goes public on its own, no organizer click (FR-EVT-06)**: `Browser`
      Create an automatic-mode event with `registrationOpenAt` a few seconds in the future. As a different, no-role account, the event is invisible (events list, homepage, direct URL all 404/omit it) until that moment passes, then it appears with zero organizer action, `status` still literally `draft` in the DB the whole time (only `displayStatus` and visibility changed). Reported live ("I think \[Make public\] is not required, since the event goes live on its own once the registration date hits"), that claim wasn't true until this fix; previously an automatic-mode event stayed invisible forever unless an organizer clicked Make public, regardless of the clock. `isEventVisible`/`isVisibleCondition` is the one shared check now used everywhere `status !== "draft"` used to be checked directly (events list, `findOne`, search, gallery, widget).

- [ ] **Lifecycle mode is permanent (FR-EVT-06)**: `API only`
      `PATCH` an automatic-mode event nulling out any of the six dates, or a manual-mode event setting any of them: both return `409 LIFECYCLE_MODE_LOCKED`. The three date pairs are all-or-none at creation too: supplying some but not all six returns `400 VALIDATION_ERROR`.

- [ ] **Automatic mode: a date already in the past is locked (FR-EVT-06)**: `Browser`
      Once registration has genuinely started (`registrationOpenAt` has passed), the organizer dashboard's `Registration opens` field greys out and can't be edited; `Registration closes` onward stay editable. As each phase's own opening time passes, that field locks too, in order. Direct API: `PATCH` with a _different_ value for a field whose existing stored value is already `<= now()` returns `409 LIFECYCLE_DATE_LOCKED`; re-sending the same unchanged value is a no-op, not an error.

- [ ] **Automatic mode: the full date chain is enforced, not just adjacent pairs (FR-EVT-06)**: `Browser`
      `registrationOpenAt < registrationCloseAt <= submissionOpenAt < submissionCloseAt <= judgingOpenAt < judgingCloseAt`, checked end to end on both create and update. On the organizer dashboard, each date field's picker won't offer a value earlier than the field right before it, so an out-of-order date can't even be entered; typing one in anyway (where the browser allows it) is still rejected before the request fires, and the backend independently re-checks the same chain either way. Direct API: creating or updating an event with, say, `submissionOpenAt` before `registrationCloseAt` returns `400 VALIDATION_ERROR` (found live: this specific pair wasn't checked at all, unlike every other adjacent pair in the chain).

- [ ] **Manual mode: forward-only status once real data exists (FR-EVT-06)**: `API only`
      Team formation, submissions, judge assignment, and scoring are each gated on the event's current `status` (`registration_open`, `submissions_open`, `judging` respectively), not on any timestamp. Reverting `status` backward is allowed only while there's nothing to lose: once a submission exists, reverting to `draft`/`registration_open` returns `409 SUBMISSIONS_EXIST`; once a score or pairwise comparison exists, reverting past `submissions_open` returns `409 JUDGING_STARTED`.

- [ ] **Manual mode: status can't skip ahead (FR-EVT-06)**: `Browser`
      From `draft`, `PATCH /events/:id` with `status: "judging"` (or any non-adjacent forward status) returns `409 STATUS_MUST_BE_SEQUENTIAL`; only `status: "registration_open"` (the immediate next one) succeeds. Reported live ("the organizer should only be allowed to move to the next status from the current one... blocked from moving to any other status directly, from the UI as well as the backend"), previously any forward jump was accepted unconditionally. The organizer dashboard's status dropdown now only ever lists current status + 1 as the forward option (backward options, still guarded per the bullet above, stay listed).

- [ ] **Publish and archive, both modes (FR-EVT-06)**: `API only`
      Setting `status: "results_published"` directly via `PATCH /events/:id` is always rejected (`409 USE_PUBLISH_ENDPOINT`), only `POST .../results/publish` can set it, and (in manual mode) only once `status` is already `judging`. `status: "archived"` is rejected unless the event is currently `results_published` (`409 RESULTS_NOT_PUBLISHED` otherwise). Once archived, every further status change is rejected (`409 EVENT_ARCHIVED`), it's a terminal state in both modes.

- [ ] **Events only move to "Past" once archived, never before, in either lifecycle mode (FR-EVT-06)**: `Browser`
      Create an event (either mode), move it all the way to `judging`, then `results_published`, at every one of those steps it must still appear under the events list's "Active" tab and the homepage's active-events section, and must NOT appear under "Past". Only once the organizer explicitly archives it does it move to "Past" and drop out of "Active". This went through two bugs found in sequence. First (manual mode only): `submissionCloseAt` is always `null` for manual-mode events, and the original filter's SQL compared `null + interval` against `now()`, which evaluates to `NULL` and is silently excluded by `WHERE`, every manual-mode event was invisible in both tabs regardless of status. That was fixed by branching on lifecycle mode, but the manual-mode branch still classified `judging`/`results_published` as "Past" with no organizer action. Reported live as unwanted ("events should move to past events only once they get archived by the organizer, otherwise under no circumstance should they move to past events"). The filter is now just `status = 'archived'` for both modes, no branching and no timestamps at all.

- [ ] **Tracks**: `Browser`
      Organizer dashboard → **Add a track**.

- [ ] **Prizes**: `Browser`
      Organizer dashboard → **Prizes**: add one event-wide and one scoped to a track. Both appear on the public event page.

- [ ] **Prize winner count (FR-EVT-01)**: `Browser`
      Adding a prize prompts for how many winners it has (defaults to 1). Set one to 3 ("top 3 in AI/ML"); an existing prize's winner count can also be edited inline afterward via the small number input next to it on the organizer dashboard. Direct API: `POST`/`PATCH .../prizes` accept `winnerCount` (integer, minimum 1).

- [ ] **Prize winner count is visible to participants (FR-EVT-01)**: `Browser`
      Open the public event page (not the organizer dashboard) for an event with a 3-winner prize, its card must show "3 winners" alongside the name/track/description. Found live: this was only ever shown on the organizer dashboard's edit form; participants had no way to tell a 1-winner prize from a 3-winner one.

- [ ] **Custom questions**: `API only`
      No dashboard form yet; create and answer via `curl`. Backend enforces required questions at submit time.

  ```bash
  # as the organizer (see the auth recipe under T4 for cookies.txt)
  curl -b cookies.txt -X POST http://localhost:3001/api/v1/events/EVENT_ID/custom-questions \
    -H "Content-Type: application/json" -H "Origin: http://localhost:3001" \
    -d '{"label":"Elevator pitch","type":"text","required":true}'
  ```

- [ ] **Team formation by invite link**: `Browser`
      As a participant, `/events/:id/team` → create a team, copy the invite code. In another account, join with that code.

- [ ] **Organizer/judge can't also register (FR-TEAM-05)**: `Browser`
      As an organizer or an accepted judge for an event, visit `/events/:id/team`: shows a blocking message ("you organize or judge this event...") instead of the create/join forms. Direct API: `POST /events/:id/teams` or `/teams/join` as that same user returns `409 CONFLICT`, at any event status. Reverse direction: a participant already on a team can't accept a judge/co-organizer invite for the same event either (`409 CONFLICT` on accept). Found live: accepting an invite granted the role immediately server-side, but the notifications bell didn't refresh the client's cached role list afterward, so a check like this page's could read stale state (no role yet) right after acceptance until some unrelated later reload.

- [ ] **Team size limit (4)**: `Browser`
      Join a 5th distinct account to a team that already has 4 members: should be rejected, not silently accepted.

- [ ] **Draft → submit lifecycle**: `Browser`
      `/events/:id/submit`: pick a track and save a draft, edit it, then **Submit for judging**. Fields lock once submitted. The track itself is chosen only once, at creation: reopening an existing draft/submission shows it as a locked, read-only label instead of a `<select>`, since track-scoped judge assignment depends on it never silently changing underneath an assignment.

- [ ] **Deadline enforcement (server-side)**: `API only`
      Dashboard doesn't expose deadline editing yet; create an event via `curl` with `submissionCloseAt` a few seconds out, wait, then try to submit. Should be a clean 409, not a 500.

- [ ] **Judging window enforcement (FR-EVT-01/02)**: `API only`
      Create an event via `curl` with `judgingOpenAt` in the future: a judge attempting `PUT /judging/scores/:id` or `POST .../submit` should get `409 JUDGING_NOT_OPEN`. Create one with `judgingCloseAt` already passed: same call should get `409 JUDGING_WINDOW_CLOSED`. A pairwise-mode event's `POST .../pairwise/compare` is held to the same rule. Found live: this window existed as an organizer-set field but was never actually enforced anywhere; a judge could score whenever they wanted regardless of the declared window.

- [ ] **judgingOpenAt can't precede submissionCloseAt (FR-EVT-02)**: `API only`
      `POST /events` (or `PATCH` an existing one) with `judgingOpenAt` earlier than `submissionCloseAt`: should be a clean `400 VALIDATION_ERROR`, checked against the merged/effective values on update, not just whichever field the request happened to touch.

- [ ] **Status badge reflects reality, not a stale label (FR-EVT-05)**: `API only`
      Automatic-mode events only: create one with `registrationOpenAt` in the future and `submissionOpenAt` already past it (both still future at creation, per FR-EVT-06's own check): the response's `displayStatus` should say `submissions_open` once real time passes `submissionOpenAt`, regardless of the stored `status` column. `draft`/`results_published`/`archived` always pass through unchanged in both fields, since those are genuinely organizer-triggered, not derived. Manual-mode events have no such derivation: `displayStatus` always equals `status` exactly, since there are no dates to compute from.

- [ ] **Public gallery**: `Browser`
      Visit an event's page while signed out: submitted projects with an open gallery should be visible; drafts never are.

- [ ] **Gallery search / track / tag filter**: `API only`
      No search box in the UI yet; query params work directly.
  ```bash
  curl "http://localhost:3001/api/v1/events/EVENT_ID/gallery?search=neural"
  curl "http://localhost:3001/api/v1/events/EVENT_ID/gallery?tag=react"
  ```

---

## T2: Judging

Weighted rubrics, backend-enforced assignment isolation, and cross-judge normalization.

- [ ] **Create a weighted rubric**: `Browser`
      Organizer dashboard → **Create a rubric**. Criterion weights must sum to 1.00: try submitting with them off (e.g. 0.9) and confirm it's rejected.

- [ ] **Judge invitation, scoped to a track**: `Browser`
      Organizer dashboard → **Invite a judge** (the judge needs an account already; no email delivery, see Limitations). Try an email with different casing than they registered with: should still find the account.

- [ ] **Algorithmic assignment**: `Browser`
      Organizer dashboard → **Assign judges (algorithmic)**, pick a track and minimum judges per submission.

- [ ] **Algorithmic assignment is load-balanced (FR-JASSIGN-02)**: `Browser`
      Set up 2+ judges with different track scopes (one scoped narrowly, one scoped to everything) and one submission per track. Run assignment per track: the narrowly-scoped judge should be picked for the track they're eligible for, not passed over in favor of the broadly-scoped judge every time. Found live, reported directly: a plain rotating offset reset on every call, so a judge scoped to only one track could end up with zero assignments while a judge scoped to every track collected several. Now genuinely load-balanced (least-loaded eligible judge first, event-wide, updated as the run proceeds) with a fewest-track-scopes tie-break for judges tied on load.

- [ ] **Assignment gated on the judging phase, not just submission close (FR-JASSIGN-02)**: `API only`
      In automatic mode, `submissionCloseAt` passing isn't enough on its own, assignment is rejected (`409 JUDGING_NOT_STARTED`) until `judgingOpenAt` has also passed. In manual mode, until `status` is `judging`. Found live: this used to check only `submissionCloseAt`, so an organizer could assign judges the moment submissions closed even when `judgingOpenAt` was deliberately later still.

- [ ] **Role isolation, backend-enforced**: `API only`
      As a participant (not a judge), try hitting a judging route directly, e.g. `GET /events/:id/judging/queue`. Should be 403, regardless of what the UI shows.

- [ ] **Judge scoring queue**: `Browser`
      As an assigned judge, `/events/:id/judge`: open a queue item, move the sliders, add feedback, submit.

- [ ] **Live progress dashboard**: `Browser`
      Organizer dashboard's **Judging progress** table updates once a judge submits a score.

- [ ] **Cross-judge normalization (rank flip)**: `API only`
      Have one generous judge and one harsh judge score the same two submissions. The raw average and the normalized ranking can disagree on the winner: that's the point. See `JUDGING.md` for the worked numbers.

  ```bash
  curl -b cookies.txt "http://localhost:3001/api/v1/events/EVENT_ID/judging/results/normalization-proof?rubricId=RUBRIC_ID"
  ```

- [ ] **CSV export at every stage**: `API only`
      Resources: `registrations, teams, submissions, assignments, scores, normalized-results, votes, audit-log`.

  ```bash
  curl -b cookies.txt "http://localhost:3001/api/v1/events/EVENT_ID/export/scores.csv" -o scores.csv
  ```

- [ ] **JSON export, same resources (FR-EXP-01)**: `API only`
      Every resource above also exports as JSON, `.json` instead of `.csv` on the same URL, exact same rows. Added on request as an equivalent alternative to CSV.

  ```bash
  curl -b cookies.txt "http://localhost:3001/api/v1/events/EVENT_ID/export/scores.json" -o scores.json
  ```

- [ ] **Bulk import, CSV or JSON (FR-BULK-01)**: `Browser`
      Organizer dashboard → Data tab → **Import**: pick a resource (teams/registrations/submissions), upload either a `.csv` file (documented columns) or a `.json` file (an array of row objects with the same column names), the format is detected from the file. Each row is validated independently; a bad row is reported, the rest still import. Direct API: `POST .../import/:resource` with a `csv` field (CSV text) or a `json` field (an array), never both required.

- [ ] **Bulk import blocks duplicate entries (FR-BULK-01)**: `Browser`
      Import a `teams` file with two rows using the same `ownerEmail` (two different team names), one row succeeds, the other fails with "already on team ... for this event." Import a second `teams` file naming that same owner again (a separate import call, not just the same file), also rejected, proving the check is against live DB state, not just within-file. Import a `registrations` row for someone already on a team for this event, rejected the same way. Import a `teams` row whose name already exists (even with different leading/trailing whitespace, or via JSON where the CSV parser's trimming doesn't apply automatically), rejected as a duplicate name. A `submissions` row for a team that already has a submission in that _same_ track is rejected; the same team submitting to a _different_ track is allowed (FR-TEAM-03, one submission per track, not one ever).

- [ ] **Full event archive: export from the event, import from the events list (FR-BULK-02)**: `Browser`
      Export lives on the event's own organizer dashboard (Data tab → **Download full event archive**) since it's naturally about _that_ event. Import lives on the events list page instead, next to **Create event**, importing an archive always creates a brand-new event (the importer becomes its organizer), never touches an existing one, so it doesn't belong inside any single event's dashboard. Found live: it used to sit inside an existing event's dashboard, which made retrying an import look like "nothing happened" (a new, unrelated event was created each time, but the page you were looking at never changed). Stays JSON-only, no CSV form, since it's a relational graph, not a flat resource.

---

## T3: Public

Voting, comments, a results-publish gate, and the anti-abuse layer underneath all of it.

- [ ] **Community voting**: `Browser`
      Set **Voting mode** and **Voting access** in the organizer dashboard's Event settings, then `/events/:id/vote`.

- [ ] **Quadratic voting cost**: `Browser`
      Set voting mode to `quadratic`. Casting _n_ votes on one project costs √n of a fixed 10-credit voice budget (per the brief's own spec, not the textbook n² formula). 1 vote costs 1; 4 votes costs 2. Because the cost is a square root, spreading votes is cheap: 9 votes on one project plus 4 on another only costs √9 + √4 = 5, well under budget, both succeed, no 409. To actually see the `409 CONFLICT` (naming your remaining balance), push the running total over 10, e.g. 9 on project A (cost 3) then 64 on project B (cost 8, total 11).
      Reported live as "I gave 25 votes and it recorded 25 votes, shouldn't it be 5?", this is correct, not a bug: `votesCast` (what the tally/ranking shows) is the raw vote count you chose (25), and `costPaid` (√25 = 5) is separately how much of your 10-credit budget that purchased. The tally intentionally shows votes (the intensity of support), never the cost, showing 5 instead would conflate the budget mechanic with the actual voice being recorded.

- [ ] **Comments on gallery projects**: `Browser`
      Open a submission's detail page (click through from the gallery), post a comment while signed in. Signed out, you're prompted to sign in instead.

- [ ] **Organizer vote tally, pre-publish (FR-RESULT-02)**: `Browser`
      Organizer dashboard → **Results** tab → "Vote tally" section, visible whenever `votingMode !== "disabled"`, regardless of the event's publish status. Cast some votes from another (signed-out) tab, wait up to 30s or reload, the tally updates without needing to publish results or navigate to the separate "View results" page. Reported live as "I don't know from where to view and verify the vote tally as an organizer", the capability already existed API-side (organizers were always exempt from FR-RESULT-02's hide-until-published rule) but had no direct surface in the dashboard.

- [ ] **Results hidden until published**: `Browser`
      `/events/:id/results` before the organizer clicks **Publish results**: should say so, not show scores.

- [ ] **Publish blocked while a submission is unjudged (FR-RESULT-04)**: `Browser`
      On the organizer dashboard's Results tab, a submitted project with no completed score/comparison shows a warning banner naming it and disables **Publish results**. Score it (or delete/withdraw it), and the banner clears and the button re-enables. Direct API: `POST .../results/publish` returns `409` with `error.code: "UNJUDGED_SUBMISSIONS"` while any are outstanding; `GET .../results/unjudged` lists them by id and name.

- [ ] **Track-wise results alongside overall (FR-RESULT-05)**: `Browser`
      `/events/:id/results`, a rubric-mode event with 2+ tracks and a shared rubric: each rubric section shows an "Overall" table (every submission it scored, one scale) followed by one table per track, each independently ranked 1..N using the same scores. A track's table only ever contains that track's own submissions, a strong submission in a different track doesn't affect another track's ranking. Found live: only the overall ranking existed anywhere before this.

- [ ] **Every participant sees their placement; a prize win is separate (FR-RESULT-06)**: `Browser`
      Once results publish, every participant with a submission, not just whoever came first, sees a placement banner on the event page ("#N of M in <label>", for Overall and each track they're in) and a matching item in the notifications bell. A prize win (rank at or better than that prize's `winnerCount`, within its own track or overall) shows as a separate, distinct banner/notification naming the prize. Found live: only rank 1 produced any notification at all, and it was worded as an unconditional "you won."

- [ ] **Rank/win notifications don't reappear once read; judging reminders and invites persist until acted on (FR-NOTIF-01)**: `Browser`
      With a rank/win item showing in the bell, open the dropdown (item is visible), close it again, then reload the page or wait for the next poll, that item is gone and the unread count no longer includes it. A pending-judging reminder and a judge/organizer invite both behave differently and identically to each other: opening (and closing) the bell must NOT make either one disappear, a judging reminder only goes away once its underlying count actually reaches 0 (nothing left to judge), and an invite only once you actually click Accept or Decline. This was corrected after an initial version wrongly dismissed judging reminders on read too. Read state (for rank/win only) is per signed-in account (`localStorage`, keyed by user id), switching accounts in the same browser must not carry another account's read state over.

- [ ] **Randomized ballot order**: `Browser`
      Open the vote page in two different browser profiles (or an incognito window): project order differs per voter, but stays the same for one voter across reloads.

- [ ] **Rate limits**: `API only`
      Post more than 10 comments in a minute as the same user, or attempt more than 10 sign-ins in a minute: both should start returning 429.

- [ ] **Duplicate-content detection**: `Browser`
      Organizer dashboard's **Duplicate submissions** panel flags two projects with near-identical name/description/repo (whitespace and casing don't defeat it).

- [ ] **Readable, tamper-evident audit trail**: `API only`
      The verify endpoint is public; no login needed. It recomputes the whole hash chain and reports exactly where it breaks, if it breaks.
  ```bash
  curl "http://localhost:3001/api/v1/events/EVENT_ID/audit-log/verify"
  # -> {"valid":true,"entriesChecked":N}
  ```

---

## T4: Stretch

Everything here is a real, documented API route; none of it has a dashboard page yet, so every row uses `curl`.

- [ ] **Getting a session for curl**: `API only`
      Every authenticated route below needs this first. The `Origin` header is required: Better Auth rejects requests without one.

  ```bash
  curl -c cookies.txt -X POST http://localhost:3001/api/v1/auth/sign-in/email \
    -H "Content-Type: application/json" -H "Origin: http://localhost:3001" \
    -d '{"email":"organizer1@hackpulse.local","password":"helloworld"}'
  ```

- [ ] **Signed webhooks**: `API only`
      Register a target, trigger it (e.g. submit a project), inspect the delivery log. The payload is HMAC-SHA256-signed with the secret returned here.

  ```bash
  curl -b cookies.txt -X POST http://localhost:3001/api/v1/events/EVENT_ID/webhooks \
    -H "Content-Type: application/json" -H "Origin: http://localhost:3001" \
    -d '{"targetUrl":"https://webhook.site/your-id","subscribedEvents":["submission.received"]}'
  ```

- [ ] **Certificate generation & download**: `API only`
      `type` is `participation`, `winner`, or `judge`. Rendering happens on a queue; wait a couple seconds before downloading.

  ```bash
  curl -b cookies.txt -X POST http://localhost:3001/api/v1/events/EVENT_ID/certificates/generate \
    -H "Content-Type: application/json" -H "Origin: http://localhost:3001" \
    -d '{"type":"judge","recipientIds":["JUDGE_USER_ID"]}'
  ```

- [ ] **Publicly verifiable judge record**: `API only`
      The `judge`-type certificate embeds a QR code pointing at this: anyone can check it, no account needed.

  ```bash
  curl "http://localhost:3001/api/v1/verify/judge-record/RECORD_ID"
  ```

- [ ] **Embeddable gallery widget**: `API only`
      Standalone HTML, no auth, safe to drop in an `<iframe>` on an organizer's own site.

  ```bash
  curl "http://localhost:3001/api/v1/events/EVENT_ID/gallery/widget?theme=dark"
  ```

- [ ] **Banner image and gallery widget: draft events stay hidden (FR-EVT-06/FR-WIDGET-01)**: `Browser`
      Set `bannerImageUrl` to `javascript:alert(1)` on an event, rejected (`httpUrl()` only accepts `http`/`https`); a normal `https://…` URL is accepted and shows at the top of the event page and on its card in the events list/homepage; blank falls back to the generated default banner. Separately: set `galleryVisibility: "open"` on a still-draft event (or an automatic-mode one before `registrationOpenAt`) and, as a non-role viewer, hit both `GET .../gallery` (404, not the submissions list) and `GET .../gallery/widget` (renders "This event's gallery is not public," not real data). Found live that only `galleryVisibility` was checked, not whether the event itself was visible at all, which would have leaked a not-yet-announced event's existence and submissions through either endpoint.

- [ ] **Bulk archive export / import round-trip**: `API only`
      Export a full event, import it back: you get a genuinely independent copy of it, owned by whoever imports.
  ```bash
  curl -b cookies.txt "http://localhost:3001/api/v1/events/EVENT_ID/export/archive" -o archive.json
  curl -b cookies.txt -X POST http://localhost:3001/api/v1/import/archive \
    -H "Content-Type: application/json" -H "Origin: http://localhost:3001" \
    --data-binary @archive.json
  ```

---

## Bonus: Named challenges

The four extra-credit tracks from the brief.

- [ ] **Normalization Proof**: `API only`
      Same endpoint as the T2 row above: `rankChanged: true` on real, freshly-scored data is the proof. Statistician-grade writeup in `JUDGING.md` §3.

- [ ] **Pairwise mode (Bradley-Terry)**: `Browser`
      Sign in as judge5 or judge6 on the seeded **Open Source Weekend** event (the one seeded event using `scoringMode: pairwise`; see `SEED-DATA.md`) and go to its judge page: two submissions side by side, pick the better one or call it a tie, and the next pair loads immediately (`apps/web/components/pairwise-judging.tsx`). Found live and fixed: this had no UI at all until now; the backend (`PairwiseService`, `bradley-terry.ts`) was fully built and tested, but nothing in `apps/web` ever called `/pairwise/next` or `/pairwise/compare`, so a judge assigned to a pairwise event had no way to actually do the job through the product. Same endpoints, still callable directly if you'd rather:

  ```bash
  curl -b cookies.txt "http://localhost:3001/api/v1/events/EVENT_ID/pairwise/next?trackId=TRACK_ID"
  curl -b cookies.txt -X POST http://localhost:3001/api/v1/events/EVENT_ID/pairwise/compare \
    -H "Content-Type: application/json" -H "Origin: http://localhost:3001" \
    -d '{"trackId":"TRACK_ID","submissionA":"A_ID","submissionB":"B_ID","winner":"a"}'
  ```

- [ ] **Turning pairwise mode on (FR-PAIR-01)**: `Browser`
      Organizer dashboard → Setup tab → Event settings → **Scoring mode** select (`rubric`/`pairwise`), right next to gallery visibility and voting mode. Reported live ("why don't we have any UI for pairwise mode?"): the judging UI above was real, but nothing let an organizer actually turn pairwise mode on without a direct API call (`PATCH /events/:id` with `scoringMode`), no control existed in the create-event form or the dashboard. Freely switchable any time, same as the settings next to it; no backend lock exists on changing it after tracks/submissions/scores already exist, so the UI doesn't add one either.

- [ ] **Pairwise comparison cards link out to the full submission (FR-PAIR-01)**: `Browser`
      Each comparison card shows name, tagline, and tech tags, plus an **"Open full submission ↗"** link that opens `/submissions/:id` in a new tab (description, tags, and Repository/Live demo/Demo video links, whichever the submission actually has set), the comparison flow isn't interrupted. Reported live in two passes: first "Cannot open the submission, only the name and description is visible... can't see the demo or the github link," then, after inlining that material directly onto the card, "Repository link looks very congested, and cannot see the demo video link", a narrow half-width card showing a full description plus three links reads as one cramped block, and a submission missing a link or two just looked lopsided. Linking out to the existing, already-full-width detail page (same one the public gallery uses) was the fix, and a more literal answer to "cannot open the submission" than any more on-card tweaking would have been. Also reported in the first pass: "the 'This one is better' button is not equally aligned for all submissions", still fixed the same way, each button pinned to the bottom of its card (`mt-auto`) rather than sitting right after the tagline, so two cards with different content heights still line their buttons up.

      A third pass found the fix incomplete: with two submissions whose taglines/tags differ in length, the pick button lined up correctly (it had `mt-auto`) but the **"Open full submission"** link right above it didn't. Reported live as "alignment of the view full submission button is very congested... if one project has a bigger description and one has smaller, the button is not aligned properly." Fixed by moving `mt-auto` onto a wrapper around *both* the link and the button, so the whole pair moves together as one unit to the bottom of the card, with the link always sitting the same fixed distance above the button regardless of what's above it.

- [ ] **Pairwise mode doesn't loop once every pair's been compared (FR-PAIR-03)**: `Browser`
      As a judge, compare every possible pair in a track (with `n` submitted submissions, that's `n·(n−1)/2` comparisons). The next comparison request shows a plain "You've compared every pair in this track" message, not another pair, and never the _same_ pair or a rotating repeat of ones you've already done. Reported live, verbatim: "the judge is stuck in a loop... these comparisons keep repeating, neither does the notification go away! Once a judge has picked, it should get recorded and not appear again!" Root cause: `GET .../pairwise/next` used to fall back to re-serving a pair once every pair had been seen once, and because its own "least-compared" selection logic recomputes fresh counts on every call (including a call that immediately follows a _repeat_ vote), it didn't settle on one static repeat, it quietly rotated through every pair in the track forever, which is indistinguishable from a real bug to a judge who'd genuinely finished. Also silently recorded a fresh duplicate `pairwise_comparisons` row on every one of those repeat votes, pure noise, not real judgment, skewing the Bradley-Terry ranking. Fixed two ways: `next()` returns `409 ALL_PAIRS_COMPARED` once a track is exhausted for that judge, and `compare()` independently rejects (`409 ALREADY_COMPARED`) a repeat of a pair the judge already voted on, so a stale frontend or a direct API call can't reintroduce the same pollution.

- [ ] **Pairwise judge gets a pending-work notification (FR-PAIR-01a)**: `Browser`
      As a judge on a pairwise-mode event with unfinished comparisons (at least one scoped track has a pair you haven't compared yet), the notifications bell shows a judging reminder, the same as rubric mode's. It goes away once every scoped track is genuinely exhausted (see the loop-fix row above), if it doesn't go away, check whether a _different_ scoped track still has real, untouched pairs; the count is a sum across every track a judge is scoped to, not just whichever one they're currently looking at. Reported live ("did not receive any notification on judging the submission"): this reminder only ever checked the rubric-mode assignment queue, which is always empty for a pairwise event, so it never appeared no matter how much real work was pending. Direct API: `GET /events/:eventId/pairwise/progress` (judge-only, self-scoped) returns `[{trackId, trackName, remaining, totalPairs}]`.

- [ ] **Organizer sees pairwise judging progress (FR-PAIR-01a)**: `Browser`
      Organizer dashboard → Results tab → **Judging progress** section, for a pairwise-mode event: one row per (judge, track), judge name, track name, pairs compared / total possible, a Not started/In progress/Done badge, instead of rubric mode's per-judge table (which stayed empty, since pairwise mode never writes to the table it reads). **Per-submission coverage** right below it shows an explanatory note instead of a table ("Per-submission coverage isn't tracked the same way in pairwise mode, see Judging progress above") rather than an empty or misleading one; a submission's pairwise "coverage" isn't a single number the way rubric mode's assigned/completed count is. Reported live: "nothing is shown on judging progress and per-submission coverage either." Direct API: `GET /events/:eventId/pairwise/organizer-progress` (organizer-only).

- [ ] **Pairwise results explain why there's no "overall" (FR-RESULT-05)**: `Browser`
      On the results page for a pairwise-mode event with 2+ tracks, a short note appears above the pairwise section explaining rankings are shown per track only, with no combined ranking across tracks, and why (Bradley-Terry strength is only meaningful within one track's own comparison graph). Asked live: "how are results going to show for this pairwise format? I hope results are visible overall as well as track-wise", per-track was already correct and complete (Bradley-Terry has no mathematically valid "overall" the way z-score normalization gives rubric mode one), the page just never said so.

- [ ] **Results show submission and team names, not raw ids (FR-RESULT-05a)**: `Browser`
      `/events/:eventId/results`, every table (rubric overall, rubric track-wise, pairwise, community votes) shows each row as the submission's actual name with its team name underneath, never a bare id. Reported live, with a screenshot: "only the submission id is showing up... no one will be able to make out what this even means. The name of the project and team name should be visible in results. This needs to be fixed throughout the application." All four tables shared the same root cause (`ResultsService.assemble` never joined out to `submissions`/`teams` at all, just passed through whatever `NormalizationService`/`PairwiseService`/`VotingService` returned) and the same fix (one shared join, `submissionInfoMap`, done once in `assemble()`).

- [ ] **Threat model**: `Doc`
      `THREAT-MODEL.md`: nine named attacks, each marked mitigated (with a code reference) or honestly not.

- [ ] **API First**: `Doc`
      Every action above is the same API the web app calls; nothing is UI-only. `docs/openapi.yaml` is generated (`pnpm --filter api run openapi:export`), not hand-written, and matches the live spec at `GET /api/v1/docs-json` exactly (confirmed by diffing both path sets).

---

## Known limitations

- **No email delivery.** A judge "invite" grants a role to an _existing_ account. They need to register first; there's no invite-by-email flow.
- **Auth rate limits will bite a fast manual test.** Sign-up allows 30 requests/min, sign-in 10/min, per IP. Creating a dozen throwaway test accounts back-to-back is fine; scripting fifty in ten seconds isn't.
- **Background jobs run in-process with the API**, not a separate worker. Certificate rendering and webhook delivery are correct and queued, but under heavy concurrent load they share the same event loop as request handling: a real concern at hackathon scale, a non-issue for one person testing.
- **The web UI is deliberately plain** and doesn't expose every capability the API has: certificate download, webhook management, bulk import/export, gallery search/filter, custom-question creation/answering, and deadline editing are all real and tested, but `curl`-only for now. (Pairwise judging used to be on this list; it now has a real UI, see above.)
- **No automated judge-collusion detection** beyond the zero-variance case normalization already handles on its own; see `THREAT-MODEL.md` §4 for what that does and doesn't cover.

---

_Built against the live Docker stack: every row above was exercised for real (browser automation or a direct API call), not just unit-tested. See `README.md` and `.dogfood.toml` for the project's own honesty ledger._
