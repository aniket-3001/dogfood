# Dogfood Hackathon — Understanding Brief

Organizer: Hackathon Raptors (35 events run since 2023, 85 countries, ~12/year).
Product to build: **a submission-and-judging portal** — the same tool Hackathon Raptors will self-host and run its own future events on if we win.

## 1. Why this exists (the gap)

Every incumbent (Devpost, Devfolio, TAIKAI, DoraHacks, HackerEarth, Unstop) ships the same nine features — microsite, registration, teams, submission, gallery, judge scoring, community voting, organizer dashboard, CSV export — and then stops:

- No platform supports weighted judging criteria configurably; the market leader tells organizers to judge offline in a spreadsheet if they need that.
- "Automatic score normalization" is advertised everywhere, documented nowhere.
- Community voting is universally gameable; the standard mitigation is "keep the prize small and hide results."
- None have an official public API — the ecosystem runs on scrapers and downloaded CSVs.

Open-source alternatives (Gavel/HackMIT's pairwise Bradley-Terry ranking, JunctionApp, Dribdat, Quill, Hibiscus) each have a good idea but nobody has assembled a modern, self-hostable, API-first whole.

**The ask:** don't build a demo of a platform — build the one Hackathon Raptors will actually run events on starting Monday. MIT or Apache-2.0, no CLA, no assignment, repo stays ours.

## 2. Ten pipeline stages (the real shape of the problem)

Registration → Teams → Submissions → Eligibility → Judge assignment → Scoring → Normalization → Results → Certificates → Archive/query. Each stage has its own state and feeds the next; a bug in an early stage corrupts judging — the part participants actually came for.

## 3. Tier ladder (cumulative — each tier assumes the last)

### T1 — Core (required gate; unscored if missed)

- Auth + sessions
- Real backend role model: visitor, participant, judge, organizer, admin
- Event creation: configurable dates, tracks, prizes
- Team formation by invite link
- Project submission, draft-and-edit until deadline
- Deadline enforcement that actually holds (server-side, not just UI-disabled)
- Public gallery with search/filter
- Submission field set (stable across all platforms studied): name, tagline, long description, thumbnail, image gallery, hosted demo video URL, repo URL, live link, tech tags, track, + organizer-defined custom questions.

### T2 — Judging (where real engineering starts)

- Judge invitation + assignment, batch or algorithmic
- Weighted, organizer-configurable rubric (competitors either can't weight at all, or ship one fixed 5-criterion rubric platform-wide)
- **Role isolation enforced in the backend**, not the UI:
  - Judge cannot see another judge's scores
  - Track judge cannot see another track
  - Verified by acceptance suite test T2.03
- Live progress dashboard (who hasn't started)
- Cross-judge normalization — method documented and defended
- CSV export at every stage

Role isolation matrix (backend-enforced, per FIG.02):

| Actor       | Own scores | Peer scores | Other track | Aggregate | Audit log |
| ----------- | ---------- | ----------- | ----------- | --------- | --------- |
| Visitor     | ✗          | ✗           | ✗           | ✗         | ✗         |
| Participant | ✗          | ✗           | ✗           | ✗         | ✗         |
| Judge       | +          | ✗           | ✗           | ✗         | ✗         |
| Organizer   | +          | +           | +           | +         | +         |
| Admin       | +          | +           | +           | +         | +         |

### T3 — Public

- Community voting, configurable access (open link / email-gated / authenticated)
- OR something better than 1-person-1-vote if defensible (e.g. quadratic voting: n votes costs √n influence)
- Comments on gallery projects
- Results hidden from everyone but organizers during the voting window
- Randomized project ordering per ballot (kills position bias)
- Real anti-abuse: rate limits, duplicate detection, readable audit trail (no DB client needed)

### T4 — Stretch

- Full REST API + webhooks covering every UI action
- Certificate/record generation
- Signed, publicly verifiable judge participation records
- Embeddable gallery widget
- Bulk import/export (so an organizer can leave the platform as easily as they arrived)

## 4. Bonus challenges (stack on top of tier score)

| Challenge           | Difficulty | Points |
| ------------------- | ---------- | ------ |
| Normalization Proof | Hard       | +5     |
| Pairwise Mode       | Hard       | +5     |
| Threat Model        | Medium     | +3     |
| API First           | Medium     | +3     |

- **Normalization Proof**: implement cross-judge normalization, show raw vs normalized scores and the resulting ranking change, on the fixture data. Statistician-grade documentation.
- **Pairwise Mode**: alternative judging mode — show judge two projects, ask which is better, recover global ranking via Bradley-Terry estimator (the Gavel approach). Sidesteps calibration entirely.
- **Threat Model**: written threat model for voting/submission abuse — sybil votes, ballot stuffing, submission scraping, judge collusion, deadline gaming. Name what's mitigated AND what isn't.
- **API First**: every UI action also available via documented API + published OpenAPI spec.

## 5. What counts as done (verification, not vibes)

1. `docker compose up` → working, seeded portal on `localhost`. No cloud account, no API key, no external service, no signup.
2. Acceptance suite (published by organizers at kickoff) runs against the build, prints tier-by-tier pass/fail. Output committed as `acceptance-report.txt`.
3. A judge should be able to confirm the tier reached from that report alone, without reading code.

### Closed loopholes (named explicitly — do not attempt)

- No hosted DB service — must run locally.
- No auth-as-a-service — build it or self-host it.
- A staging URL is not a submission — they run it, not visit it.
- "Works on my machine" is not accepted — must run offline, network off, on a laptop.

## 6. Deliverables checklist

```
your-portal/
├── README.md              ← what it does, how to run, honest limits
├── ARCHITECTURE.md        ← system shape and why
├── DATA-MODEL.md          ← schema, import/export paths
├── JUDGING.md             ← assignment strategy, scoring maths, normalization, defended
├── docker-compose.yml     ← one command → seeded, running portal
├── src/                   ← all project code
├── tests/                 ← own tests, beyond the acceptance suite
├── acceptance-report.txt  ← suite output, tier by tier
├── LICENSE                ← MIT or Apache-2.0
└── .dogfood.toml          ← tiers claimed + one-line pitch
```

Plus: public GitHub repo (OSI license), 5-minute demo video walking one full lifecycle (create event → submit → judge → publish results).

Rule of thumb: **claim tiers honestly.** README claims T3 but report shows T2 pass → scored as T2 with a gap note. Overclaiming costs more than the tier was worth. A team that says "we hit T2, here's unfinished T3 work" beats a team claiming T4 with three broken endpoints.

## 7. Scoring rubric (final)

| Criterion                     | Weight | What it actually checks                                                                                                                                                             |
| ----------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tier Completion & Correctness | 40%    | How far up the ladder, verified by the acceptance suite not the README. T1 is gate-only. Above it, correctness > breadth. Honest gap reporting rewarded; inflated claims penalized. |
| Judging Integrity             | 25%    | Backend-enforced role isolation vs. UI-painted. Normalization documented/defensible vs. "we averaged it." Readable audit trail. Vote-abuse considered proactively.                  |
| Adoptability & Operability    | 20%    | Runs Monday? One command to running, seeded with real data, docs a stranger can follow unassisted, a migration path in AND out, clean license.                                      |
| Code Quality & Innovation     | 15%    | Idiomatic to a senior reviewer in the chosen stack. Schema a DB person would defend. Plus: the one decision that makes a judge want to steal it.                                    |

## 8. Out of scope (score-killers)

1. Design mockups / Figma / frontend with hardcoded data
2. Anything needing a cloud account, hosted DB, or auth provider to start
3. Auth demo that stops at the login screen
4. Gallery with no judging, or judging with no gallery — this is one product
5. Role checks that live only in the frontend (`curl`-able other judges' scores = failure)
6. LLM dumps with no architecture doc / nobody able to defend the schema in writing
7. Closed source or non-OSI license
8. Custom hardware, GUI toolchains, or proprietary services — laptop-only
9. A renamed fork of an existing open-source platform

## 9. Rules summary

1. Open source, OSI-approved (MIT/Apache-2.0 preferred), public at submission, we keep ownership — no CLA/assignment/exclusivity.
2. `docker compose up` → working seeded portal, no cloud/hosted/external dependency.
3. Must clear T1 or it isn't judged at all.
4. All project code is original and written for this submission. Frameworks/libraries/boilerplate/AI assistance are fine; a pre-existing project or renamed OSS platform is not.
5. No hosted-service dependency — runs offline on a laptop.
6. Declare tiers claimed in `.dogfood.toml`; acceptance report is the receipt; overclaiming is penalized.
7. Team size 1–4 (solo welcome; brief rewards a pair).
8. Public GitHub repo; anonymous usernames ok but team must be reachable for written follow-up during evaluation.
9. AI tools expected and encouraged (Claude Code, Cursor, Aider, Copilot, local models) — judged on whether it holds up and whether the team can defend the schema/scoring maths in writing, not on AI usage itself.

## 10. My read on strategy

- **T1 and T2 are non-negotiable and worth doing exceptionally well** — T1 gates everything, and Judging Integrity (25%) plus half of Tier Completion (40%) live in T2's correctness. Backend-enforced role isolation is explicitly tested (T2.03) — this needs real authorization checks per-request, not conditional rendering.
- **Normalization method needs to be a documented, defensible statistical choice** (e.g. z-score per judge, min-max per judge, or Bradley-Terry via pairwise mode) — "we averaged it" is called out by name as the wrong answer.
- **Pairwise Mode + Normalization Proof bonus challenges are synergistic**: implementing Bradley-Terry pairwise ranking can double as both the T3 "something better than 1p1v" alternative AND satisfy two hard bonus challenges (+10 pts) if scoped carefully — but only after T1/T2 are solid, since tier completion is weighted 40% vs bonuses being flat point add-ons.
- **Everything must run via `docker compose up` with zero external dependencies** — this drives early architecture decisions: self-hosted Postgres/SQLite in a container, self-rolled session auth (not Auth0/Clerk/Firebase), seed script baked into startup.
- **Honesty over ambition** in `.dogfood.toml` and README — explicitly rewarded, overclaiming explicitly penalized with worse-than-baseline outcomes.

---

_This document is my working understanding of the spec as given. Next steps once you're ready: pick a stack, define the data model, and start on T1 (auth/roles/event/team/submission/gallery) before anything else._
