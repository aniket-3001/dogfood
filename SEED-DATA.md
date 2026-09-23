# Seed data reference

What `apps/api/src/db/seed.ts` creates on a fresh instance: **40 accounts, no
more** (10 participant, 10 judge, 10 organizer, 10 admin, see README.md for
the full account table), and **6 events** that reuse those same accounts in
different combinations. No account here is created more than once; every
relationship below is an existing account taking on a role (organizer,
judge, team member) on a specific event, not a new user.

The six events are deliberately not six random hackathons. Between them
they cover every major axis this project's requirements describe, so a
judge or reviewer can see and try each one without building a test event
first:

| Axis               | Values covered                                             |
| ------------------ | ---------------------------------------------------------- |
| Lifecycle mode     | automatic (4 events) and manual (2 events)                 |
| Scoring mode       | rubric (4 events) and pairwise (2 events)                  |
| Phase              | too early to judge, active judging, archived and published |
| Prize winner count | the usual one winner, and one prize with two winners       |
| Gallery visibility | open, hidden, and participants only                        |
| Voting             | quadratic, single vote, and disabled                       |
| Submission images  | real thumbnails, and the no image fallback                 |

Every date below (registration/submission/judging windows, "ran roughly N
months ago") is computed relative to `Date.now()` at the moment the seed
script actually runs, not hardcoded to a fixed calendar date. Clone this
repo and run `docker compose up` for the first time next year, and Cascade
Hacks 2026 still closed submissions "a few hours ago" and is still
mid-judging; only the event _names_ ("2025"/"2026") are fixed text, which
is cosmetic, not something any code checks against. The two manual mode
events have no dates to compute at all: their status is a fixed value the
seed script writes directly, not derived from the clock.

Regenerated automatically whenever the seed script runs on an empty
database. Restarting a stack that's already seeded leaves it untouched (see
`seed.ts`'s idempotency check). If you re-run the seed after wiping the
database, the same accounts get reused but random invite codes and IDs
differ; the relationships described below stay the same.

## Events at a glance

| Event                 | Slug                    | Organizer  | Lifecycle | Scoring  | Status                     |
| --------------------- | ----------------------- | ---------- | --------- | -------- | -------------------------- |
| Cascade Hacks 2026    | `cascade-hacks-2026`    | organizer1 | automatic | rubric   | judging (active)           |
| Winter AI Sprint 2025 | `winter-ai-sprint-2025` | organizer2 | automatic | rubric   | archived (past)            |
| Open Source Weekend   | `open-source-weekend`   | organizer2 | automatic | pairwise | archived (past)            |
| Spring Builders 2026  | `spring-builders-2026`  | organizer1 | automatic | rubric   | registration_open (active) |
| Night Market Makers   | `night-market-makers`   | organizer1 | manual    | rubric   | judging (active)           |
| Late Night Builders   | `late-night-builders`   | organizer2 | manual    | pairwise | judging (active)           |

organizer1 and organizer2 own three events each; no other organizer account
is attached to a seeded event. Deliberately kept to these two, rather than
spreading events across more accounts, so the account list stays simple to
reason about: whichever event you look at, it belongs to one of exactly two
people.

---

## Cascade Hacks 2026 (`cascade-hacks-2026`)

**Organizer:** organizer1@hackpulse.local
**Lifecycle:** automatic. **Status:** judging. Submissions closed a few
hours ago, judging is in progress, and judging closes in 2 days.
**Tracks:** AI & Machine Learning, Climate Tech, Developer Tools
**Prizes:** Grand Prize (overall) with 1 winner, Best in AI & Machine
Learning with 1 winner, Best in Climate Tech with 1 winner
**Voting:** quadratic, open link (anyone with the link, no sign in
required)

**Judges** (both scoped to all three tracks):

- judge1@hackpulse.local
- judge2@hackpulse.local

**Teams, participants, and submissions:**

| Team             | Participants               | Submission   | Track                 |
| ---------------- | -------------------------- | ------------ | --------------------- |
| Team Photon      | participant1, participant2 | TriageIQ     | AI & Machine Learning |
| Green Grid       | participant3, participant4 | GridSense    | Climate Tech          |
| Pipeline Wizards | participant5, participant6 | DriftCatch   | Developer Tools       |
| Aurora Labs      | participant7, participant8 | Lecture Loom | AI & Machine Learning |

**Who's judging what:**

| Judge  | Submission                                    | Status                                                                                                    |
| ------ | --------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| judge1 | TriageIQ, GridSense, DriftCatch, Lecture Loom | all completed                                                                                             |
| judge2 | TriageIQ, GridSense, DriftCatch               | completed                                                                                                 |
| judge2 | Lecture Loom                                  | **assigned, not yet scored** (deliberate: this is what a judge's queue with real pending work looks like) |

**Current ranking** (normalized, z-score method; judge2's still-pending
Lecture Loom score means its normalized mean reflects judge1's score alone):

1. GridSense (raw 4.38, normalized +0.46)
2. TriageIQ (raw 4.30, normalized +0.24)
3. Lecture Loom (raw 4.35, normalized 0.00)
4. DriftCatch (raw 3.98, normalized minus 0.70)

---

## Winter AI Sprint 2025 (`winter-ai-sprint-2025`)

**Organizer:** organizer2@hackpulse.local
**Lifecycle:** automatic. **Status:** archived. Ran roughly 7 months ago,
results long published.
**Tracks:** NLP & Agents, Computer Vision
**Prizes:** Grand Prize (overall) with 1 winner, Best in NLP & Agents with
1 winner, Best in Computer Vision with 1 winner

**Judges** (both scoped to both tracks):

- judge3@hackpulse.local
- judge4@hackpulse.local

**Teams, participants, and submissions:**

| Team         | Participants                | Submission    | Track           |
| ------------ | --------------------------- | ------------- | --------------- |
| Team Vertex  | participant9, participant10 | PromptPilot   | NLP & Agents    |
| Nightshade   | participant1, participant3  | LeafScan      | Computer Vision |
| Quantum Leap | participant2, participant4  | MeetingDigest | NLP & Agents    |

**Who's judging what:** judge3 and judge4 each judged all 3 submissions
(PromptPilot, LeafScan, MeetingDigest), fully scored with nothing pending.

**Final ranking:**

1. LeafScan (raw 8.68, normalized +1.28)
2. PromptPilot (raw 7.85, normalized minus 0.17)
3. MeetingDigest (raw 7.33, normalized minus 1.11)

---

## Open Source Weekend (`open-source-weekend`)

**Organizer:** organizer2@hackpulse.local
**Lifecycle:** automatic. **Status:** archived. Ran roughly 2 months ago,
results published.
**Scoring mode:** **pairwise** (Bradley-Terry), not rubric. `scoringMode`
is event wide, never mixed per track.
**Tracks:** Tooling, Documentation & DX
**Prizes:** Grand Prize (overall only, 1 winner; this event didn't run
per-track prizes)

**Judges** (both scoped to both tracks):

- judge5@hackpulse.local
- judge6@hackpulse.local

**Teams, participants, and submissions:**

| Team         | Participants                | Submission  | Track              |
| ------------ | --------------------------- | ----------- | ------------------ |
| Team Anchor  | participant5, participant7  | LintFlow    | Tooling            |
| Byte Size    | participant6, participant8  | OnboardKit  | Documentation & DX |
| Nullable     | participant9, participant1  | SchemaGuard | Tooling            |
| Team Ferrous | participant2, participant10 | DocDrift    | Documentation & DX |

(Team Ferrous/DocDrift exists only because pairwise comparison needs at
least two submissions in the same track to compare at all: Documentation
& DX had just one before this event moved to pairwise scoring.)

**Who's judging what:** judge5 and judge6 each compared the one pair
available in each track (Tooling: LintFlow vs. SchemaGuard; Documentation
& DX: OnboardKit vs. DocDrift) and agreed both times, a clean 2-0 record
either way. Not a claim that real judges always agree, just seed data
built to make the resulting ranking easy to read. See `JUDGING.md` for
what a genuinely close, low confidence pairwise ranking looks like
instead, and see Late Night Builders below for a pairwise event with
nothing compared yet.

**Final ranking** (Bradley-Terry strength, from real `pairwise_comparisons`
rows run through the actual solver in `bradley-terry.ts`, not hand typed):

- Tooling: 1. SchemaGuard (strength 2.13) 2. LintFlow (strength 0.47)
- Documentation & DX: 1. OnboardKit (strength 2.13) 2. DocDrift (strength 0.47)

Both tracks' confidence intervals are degenerate (`ciLow == ciHigh ==
strength`) in this seed data specifically: with only two unanimous
comparisons per track, every bootstrap resample reproduces the same
result, so a zero width interval is the mathematically correct output
here, not a bug. Cast one real comparison yourself
(`POST .../pairwise/compare`) and re-fetch `GET .../pairwise/rankings` to
see the interval widen once there's genuine disagreement to resample from
(confirmed live while building this).

---

## Spring Builders 2026 (`spring-builders-2026`)

**Organizer:** organizer1@hackpulse.local
**Lifecycle:** automatic. **Status:** registration_open. Registration
opened a few days ago and stays open for another 10 days or so;
submissions haven't opened yet, so there are deliberately no submissions
(or drafts) at all yet. This is the "too early to judge anything" end of
the phase spectrum.
**Gallery visibility:** hidden (nothing to show yet either)
**Tracks:** Fintech, Health Tech (rubric exists, no judges invited yet:
there's nothing to judge)

**Teams and participants** (registered, no submissions yet):

| Team           | Participants                |
| -------------- | --------------------------- |
| Team Basecamp  | participant3, participant9  |
| Team Northwind | participant4, participant10 |

---

## Night Market Makers (`night-market-makers`)

**Organizer:** organizer1@hackpulse.local
**Lifecycle:** **manual**. All six lifecycle timestamps are omitted;
`status` is set directly to `judging` by the seed script rather than
computed from the clock (see FR-EVT-06). This is the manual mode
counterpart to Cascade Hacks 2026: same idea (active judging, rubric
scoring), but the organizer moves this event through its lifecycle by
hand instead of pre-set dates.
**Tracks:** Retail & Commerce, Civic Tech
**Prizes:** Grand Prize (overall) with 1 winner, Best in Retail & Commerce
with **2 winners**: the one prize in the seed data configured for more
than one winner (FR-EVT-01), so that's actually demonstrated out of the
box instead of only reachable by editing a prize yourself.
**Banner and thumbnails:** deliberately left unset, so this event and its
two submissions render through `EventBannerOrDefault`/`ThumbnailOrInitials`'s
own no-image fallback rather than a real photo, a real code path none of
the first four events exercise (every one of them has an image set).

**Judges** (both scoped to both tracks):

- judge7@hackpulse.local
- judge8@hackpulse.local

**Teams, participants, and submissions:**

| Team         | Participants               | Submission    | Track             |
| ------------ | -------------------------- | ------------- | ----------------- |
| Corner Stall | participant1, participant6 | QueueLess     | Retail & Commerce |
| Civic Signal | participant2, participant7 | PotholeReport | Civic Tech        |

**Who's judging what:** both judge7 and judge8 are assigned to both
submissions, and **neither has scored anything yet**. Unlike Cascade Hacks
2026 (already mostly judged, one item still pending), this event is
deliberately a fresh, untouched queue: sign in as judge7 or judge8 and
there's real, unscored work waiting immediately, the manual mode and
rubric judging combination worked through hands-on rather than only read
about.

---

## Late Night Builders (`late-night-builders`)

**Organizer:** organizer2@hackpulse.local
**Lifecycle:** **manual**. Same as Night Market Makers: no lifecycle
dates, `status` set directly to `judging`. This is the manual mode
counterpart to Open Source Weekend: pairwise scoring, but nothing
compared yet.
**Scoring mode:** pairwise
**Gallery visibility:** participants_only, the one seeded event using
this setting (the others use open or hidden).
**Tracks:** Games & Play (a single track, deliberately simpler than Open
Source Weekend's two-track pairwise setup, so the seed data shows two
different shapes of pairwise event, not two copies of the same one)

**Judges** (both scoped to the one track):

- judge9@hackpulse.local
- judge10@hackpulse.local

**Teams, participants, and submissions:**

| Team              | Participants                | Submission | Track        |
| ----------------- | --------------------------- | ---------- | ------------ |
| Couch Coop        | participant3, participant8  | PixelDrift | Games & Play |
| Static Bloom      | participant4, participant9  | EchoQuest  | Games & Play |
| Small Scale Games | participant5, participant10 | TinyRealm  | Games & Play |

Three submissions in one track means three possible pairs to compare.
**Zero comparisons exist yet.** Sign in as judge9 or judge10, open the
judge page, and you'll land on a real first pairwise comparison to make,
not an already-finished example. Compare all three pairs yourself and
`GET .../pairwise/rankings` will show a real Bradley-Terry ranking with a
genuinely wide confidence interval, since three comparisons is thin data
(see JUDGING.md for what that interval means and why it's wide on
purpose).

---

## Participant reuse across events

Every participant account appears on a different team in more than one
event, same as a real person entering multiple hackathons over time. No
participant is tied to only one event:

| Participant   | Events (as a team member)                                                             |
| ------------- | ------------------------------------------------------------------------------------- |
| participant1  | Cascade Hacks 2026, Winter AI Sprint 2025, Open Source Weekend, Night Market Makers   |
| participant2  | Cascade Hacks 2026, Winter AI Sprint 2025, Open Source Weekend, Night Market Makers   |
| participant3  | Cascade Hacks 2026, Winter AI Sprint 2025, Spring Builders 2026, Late Night Builders  |
| participant4  | Cascade Hacks 2026, Winter AI Sprint 2025, Spring Builders 2026, Late Night Builders  |
| participant5  | Cascade Hacks 2026, Open Source Weekend, Late Night Builders                          |
| participant6  | Cascade Hacks 2026, Open Source Weekend, Night Market Makers                          |
| participant7  | Cascade Hacks 2026, Open Source Weekend, Night Market Makers                          |
| participant8  | Cascade Hacks 2026, Open Source Weekend, Late Night Builders                          |
| participant9  | Winter AI Sprint 2025, Open Source Weekend, Spring Builders 2026, Late Night Builders |
| participant10 | Winter AI Sprint 2025, Open Source Weekend, Spring Builders 2026, Late Night Builders |

Every judge account (judge1 through judge10) is now attached to exactly
one event apiece: judge1/judge2 to Cascade Hacks, judge3/judge4 to Winter
AI Sprint, judge5/judge6 to Open Source Weekend, judge7/judge8 to Night
Market Makers, judge9/judge10 to Late Night Builders. organizer1 and
organizer2 own all six events between them. organizer3 through
organizer10 and admin1 through admin10 aren't attached to any event at
all. They exist purely as plain accounts for you to use in your own
testing (inviting a judge, granting a co-organizer, promoting a new
organizer, and so on).
