# Seed data reference

What `apps/api/src/db/seed.ts` creates on a fresh instance: **40 accounts, no
more** (10 participant, 10 judge, 10 organizer, 10 admin, see README.md for
the full account table), and **4 events** that reuse those same accounts in
different combinations. No account here is created more than once; every
relationship below is an existing account taking on a role (organizer,
judge, team member) on a specific event, not a new user.

Every date below (registration/submission/judging windows, "ran roughly N
months ago") is computed relative to `Date.now()` at the moment the seed
script actually runs, not hardcoded to a fixed calendar date. Clone this
repo and run `docker compose up` for the first time next year, and Cascade
Hacks 2026 still closed submissions "a few hours ago" and is still
mid-judging; only the event _names_ ("2025"/"2026") are fixed text, which
is cosmetic, not something any code checks against.

Regenerated automatically whenever the seed script runs on an empty
database. Restarting a stack that's already seeded leaves it untouched (see
`seed.ts`'s idempotency check). If you re-run the seed after wiping the
database, the same accounts get reused but random invite codes and IDs
differ; the relationships described below stay the same.

## Events at a glance

| Event                 | Slug                    | Organizer  | Status                     | Submissions   |
| --------------------- | ----------------------- | ---------- | -------------------------- | ------------- |
| Cascade Hacks 2026    | `cascade-hacks-2026`    | organizer1 | judging (active)           | 4             |
| Winter AI Sprint 2025 | `winter-ai-sprint-2025` | organizer2 | archived (past)            | 3             |
| Open Source Weekend   | `open-source-weekend`   | organizer2 | archived (past)            | 4             |
| Spring Builders 2026  | `spring-builders-2026`  | organizer1 | registration_open (active) | 0 (too early) |

organizer1 and organizer2 are each used twice, deliberately, showing that
one organizer account can run more than one event, and that a second
organizer account is a full peer, not a special case.

---

## Cascade Hacks 2026 (`cascade-hacks-2026`)

**Organizer:** organizer1@hackpulse.local
**Status:** judging. Submissions closed a few hours ago, judging is in
progress, and judging closes in 2 days.
**Tracks:** AI & Machine Learning · Climate Tech · Developer Tools
**Prizes:** Grand Prize (overall) · Best in AI & Machine Learning · Best in
Climate Tech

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
4. DriftCatch (raw 3.98, normalized −0.70)

---

## Winter AI Sprint 2025 (`winter-ai-sprint-2025`)

**Organizer:** organizer2@hackpulse.local
**Status:** archived. Ran roughly 7 months ago, results long published.
**Tracks:** NLP & Agents · Computer Vision
**Prizes:** Grand Prize (overall) · Best in NLP & Agents · Best in Computer
Vision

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
2. PromptPilot (raw 7.85, normalized −0.17)
3. MeetingDigest (raw 7.33, normalized −1.11)

---

## Open Source Weekend (`open-source-weekend`)

**Organizer:** organizer2@hackpulse.local
**Status:** archived. Ran roughly 2 months ago, results published.
**Scoring mode:** **pairwise** (Bradley-Terry), not rubric — deliberately
the one event that uses it, so the Pairwise Mode bonus feature is actually
demonstrated by the default seed data instead of only reachable by
building a test event yourself. The other three events all use rubric
scoring; `event.scoringMode` is event-wide, never mixed per track.
**Tracks:** Tooling · Documentation & DX
**Prizes:** Grand Prize (overall only; this event didn't run per-track
prizes)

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
least two submissions in the same track to compare at all — Documentation
& DX had just one before this event moved to pairwise scoring.)

**Who's judging what:** judge5 and judge6 each compared the one pair
available in each track (Tooling: LintFlow vs. SchemaGuard; Documentation
& DX: OnboardKit vs. DocDrift) and agreed both times — a clean 2-0 record
either way, not a claim that real judges always agree, just seed data
built to make the resulting ranking easy to read. See `JUDGING.md` §4 for
what a genuinely close, low-confidence pairwise ranking looks like instead.

**Final ranking** (Bradley-Terry strength, from real `pairwise_comparisons`
rows run through the actual solver in `bradley-terry.ts` — not hand-typed):

- Tooling: 1. SchemaGuard (strength 2.13) 2. LintFlow (strength 0.47)
- Documentation & DX: 1. OnboardKit (strength 2.13) 2. DocDrift (strength 0.47)

Both tracks' confidence intervals are degenerate (`ciLow == ciHigh == strength`)
in this seed data specifically — with only two unanimous comparisons per
track, every bootstrap resample reproduces the same result, so a zero-width
interval is the mathematically correct output here, not a bug. Cast one
real comparison yourself (`POST .../pairwise/compare`) and re-fetch
`GET .../pairwise/rankings` to see the interval widen once there's genuine
disagreement to resample from — confirmed live while building this.

---

## Spring Builders 2026 (`spring-builders-2026`)

**Organizer:** organizer1@hackpulse.local
**Status:** registration_open. Registration opened a few days ago and
stays open for another ~10 days; submissions haven't opened yet, so there
are deliberately no submissions (or drafts) at all yet. This is the "too
early to judge anything" end of the phase spectrum, matching Cascade Hacks
(active judging) and the two archived events (fully resolved) at the other
ends.
**Tracks:** Fintech · Health Tech (rubric exists, no judges invited yet:
there's nothing to judge)

**Teams and participants** (registered, no submissions yet):

| Team           | Participants                |
| -------------- | --------------------------- |
| Team Basecamp  | participant3, participant9  |
| Team Northwind | participant4, participant10 |

---

## Participant reuse across events

Every participant account appears on a different team in more than one
event, same as a real person entering multiple hackathons over time. No
participant is tied to only one event:

| Participant   | Events (as a team member)                                        |
| ------------- | ---------------------------------------------------------------- |
| participant1  | Cascade Hacks 2026, Winter AI Sprint 2025, Open Source Weekend   |
| participant2  | Cascade Hacks 2026, Winter AI Sprint 2025, Open Source Weekend   |
| participant3  | Cascade Hacks 2026, Winter AI Sprint 2025, Spring Builders 2026  |
| participant4  | Cascade Hacks 2026, Winter AI Sprint 2025, Spring Builders 2026  |
| participant5  | Cascade Hacks 2026, Open Source Weekend                          |
| participant6  | Cascade Hacks 2026, Open Source Weekend                          |
| participant7  | Cascade Hacks 2026, Open Source Weekend                          |
| participant8  | Cascade Hacks 2026, Open Source Weekend                          |
| participant9  | Winter AI Sprint 2025, Open Source Weekend, Spring Builders 2026 |
| participant10 | Winter AI Sprint 2025, Open Source Weekend, Spring Builders 2026 |

Judges 1–6 are each scoped to exactly one event apiece (judge1/judge2 →
Cascade Hacks, judge3/judge4 → Winter AI Sprint, judge5/judge6 → Open
Source Weekend). organizer1 and organizer2 own all four events between
them. judge7–judge10, organizer3–organizer10, and admin1–admin10 aren't
attached to any event at all. They exist purely as plain accounts for you
to use in your own testing (inviting a judge, granting a co-organizer,
promoting a new organizer, and so on).
