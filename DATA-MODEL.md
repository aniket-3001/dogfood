# HackPulse — Data Model

PostgreSQL, managed through Drizzle ORM migrations. This document is the schema contract: `ARCHITECTURE.md` and `API-DESIGN.md` assume these entities and relationships. Requirement IDs (`FR-*`) are cross-referenced from `REQUIREMENTS.md`.

## 1. Entity-Relationship Overview

```mermaid
erDiagram
    USER ||--o{ SESSION : has
    USER ||--o{ EVENT_ROLE : holds
    USER ||--o{ TEAM_MEMBER : joins
    EVENT ||--o{ TRACK : contains
    EVENT ||--o{ PRIZE : offers
    EVENT ||--o{ EVENT_ROLE : grants
    EVENT ||--o{ CUSTOM_QUESTION : defines
    EVENT ||--o{ TEAM : hosts
    EVENT ||--o{ RUBRIC : defines
    EVENT ||--o{ WEBHOOK : registers
    EVENT ||--o{ AUDIT_LOG_ENTRY : records
    TRACK ||--o{ SUBMISSION : scopes
    TEAM ||--o{ TEAM_MEMBER : has
    TEAM ||--o| SUBMISSION : produces
    SUBMISSION ||--o{ SUBMISSION_REVISION : versions
    SUBMISSION ||--o{ CUSTOM_ANSWER : answers
    SUBMISSION ||--o{ JUDGE_ASSIGNMENT : receives
    SUBMISSION ||--o{ COMMENT : has
    SUBMISSION ||--o{ VOTE : receives
    RUBRIC ||--o{ RUBRIC_CRITERION : composedOf
    JUDGE_ASSIGNMENT ||--o| SCORE : produces
    SCORE ||--o{ CRITERION_SCORE : breaksDownInto
    SCORE ||--o{ SCORE_REVISION : versions
    SUBMISSION ||--o{ PAIRWISE_COMPARISON : comparedIn
    SUBMISSION ||--o{ NORMALIZED_RESULT : rankedIn
    EVENT ||--o{ CERTIFICATE : issues
    EVENT ||--o{ JUDGE_PARTICIPATION_RECORD : issues
    WEBHOOK ||--o{ WEBHOOK_DELIVERY : attempts
```

## 2. Table Specifications

Conventions: every table has `id uuid primary key default gen_random_uuid()`, `created_at timestamptz not null default now()`; tables that are ever updated after creation also carry `updated_at timestamptz`. Foreign keys are `not null` unless marked nullable. Enums are Postgres native enums.

### `users` (FR-AUTH)
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| email | citext unique | case-insensitive |
| password_hash | text | argon2id |
| name | text | |
| is_admin | boolean default false | instance-wide admin (FR-ROLE-04) |
| locale | text default 'en' | NFR-UX-02 |
| timezone | text | NFR-UX-01 |
| created_at | timestamptz | |

### `sessions` (FR-AUTH-02/03)
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK → users | |
| token_hash | text unique | opaque token, hashed at rest |
| ip | inet | |
| user_agent | text | |
| expires_at | timestamptz | |
| revoked_at | timestamptz nullable | |
| created_at | timestamptz | |

### `events` (FR-EVT)
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| slug | text unique | URL-safe |
| name | text | |
| description | text | |
| owner_user_id | uuid FK → users | primary organizer |
| timezone | text | |
| registration_open_at / registration_close_at | timestamptz | |
| submission_open_at / submission_close_at | timestamptz | enforced server-side, FR-SUB-03 |
| judging_open_at / judging_close_at | timestamptz | |
| results_publish_at | timestamptz nullable | manual publish overrides this if set earlier |
| status | enum(`draft`,`registration_open`,`submissions_open`,`judging`,`results_published`,`archived`) | FR-EVT-05 |
| gallery_visibility | enum(`open`,`participants_only`,`hidden`) | FR-GAL-03 |
| voting_mode | enum(`disabled`,`single_vote`,`quadratic`) | FR-VOTE-02 |
| voting_access | enum(`open_link`,`email_gated`,`authenticated`) | FR-VOTE-01 |
| scoring_mode | enum(`rubric`,`pairwise`) | per event or overridden per track |

### `event_roles` (FR-ROLE, FR-JASSIGN-01)
Grants a user the `organizer` or `judge` role on an event. Participant status is implied by team membership, not stored here.

| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| event_id | uuid FK → events | |
| user_id | uuid FK → users | |
| role | enum(`organizer`,`judge`) | |
| created_at | timestamptz | |

Unique on `(event_id, user_id, role)`.

### `judge_track_scopes` (FR-JASSIGN-01, FR-ROLE-03)
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| event_role_id | uuid FK → event_roles (role must be `judge`) | |
| track_id | uuid FK → tracks | |

A judge with no rows here is scoped to no tracks (deny by default).

### `tracks` (FR-EVT-01)
| id, event_id FK, name, description, sort_order |

### `prizes` (FR-EVT-01)
| id, event_id FK, track_id FK nullable, name, description |

### `custom_questions` (FR-EVT-04)
| id, event_id FK, track_id FK nullable, label, type enum(`text`,`long_text`,`url`,`number`,`single_select`,`multi_select`), options jsonb nullable, required boolean, sort_order |

### `teams` (FR-TEAM)
| id, event_id FK, name, owner_user_id FK → users, invite_code text unique, invite_code_regenerated_at |

### `team_members` (FR-TEAM-02/04)
| id, team_id FK, user_id FK, joined_at | unique `(team_id, user_id)` |

### `submissions` (FR-SUB)
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| team_id | uuid FK → teams | |
| track_id | uuid FK → tracks | |
| name, tagline, description | text | |
| thumbnail_url | text | |
| gallery_image_urls | jsonb (text[]) | |
| demo_video_url, repo_url, live_url | text nullable | |
| tech_tags | text[] | |
| status | enum(`draft`,`submitted`) | FR-SUB-02 |
| content_hash | text | for duplicate/abuse detection, FR-ABUSE-02 |
| submitted_at | timestamptz nullable | |
| updated_at | timestamptz | |

Unique `(team_id, track_id)` — FR-TEAM-03.

### `submission_revisions` (FR-SUB-04)
| id, submission_id FK, snapshot jsonb, edited_by_user_id FK, created_at |

### `custom_answers`
| id, submission_id FK, custom_question_id FK, value jsonb | unique `(submission_id, custom_question_id)` |

### `judge_assignments` (FR-JASSIGN)
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| event_id | uuid FK | denormalized for query efficiency |
| judge_user_id | uuid FK → users | |
| submission_id | uuid FK → submissions | |
| status | enum(`assigned`,`in_progress`,`completed`) | FR-DASH-01 |
| assigned_by_user_id | uuid FK | |
| assigned_at | timestamptz | |

Unique `(judge_user_id, submission_id)`.

### `rubrics` (FR-SCORE-01)
| id, event_id FK, track_id FK nullable, name, scale_min int default 1, scale_max int default 5 |

### `rubric_criteria`
| id, rubric_id FK, name, description, weight numeric(5,4), sort_order | Σ weight per rubric = 1.0000, enforced at write time |

### `scores` (FR-SCORE-02..05)
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| judge_assignment_id | uuid FK unique | one score per assignment |
| rubric_id | uuid FK | |
| status | enum(`draft`,`submitted`) | |
| raw_weighted_score | numeric(6,3) nullable | computed on submit, FR-SCORE-03 |
| overall_feedback | text nullable | |
| submitted_at | timestamptz nullable | |
| updated_at | timestamptz | |

### `criterion_scores`
| id, score_id FK, rubric_criterion_id FK, value numeric(4,2), feedback text nullable | unique `(score_id, rubric_criterion_id)` |

### `score_revisions` (FR-SCORE-05, NFR-AUDIT-01)
| id, score_id FK, snapshot jsonb, revised_by_user_id FK, created_at | append-only; raw scores are never overwritten in place |

### `normalized_results` (FR-NORM)
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| submission_id | uuid FK | |
| rubric_id | uuid FK | |
| method | enum(`z_score`,`min_max`) | FR-NORM-02 |
| raw_mean | numeric(6,3) | |
| normalized_mean | numeric(6,3) | |
| rank | int | within track |
| computed_at | timestamptz | recomputation creates a new row; latest wins, history retained |

### `pairwise_comparisons` (FR-PAIR)
| id, event_id FK, track_id FK, judge_user_id FK, submission_a_id FK, submission_b_id FK, winner enum(`a`,`b`,`tie`), created_at |

### `pairwise_rankings`
| id, event_id FK, track_id FK, submission_id FK, bt_strength numeric, rank int, ci_low numeric, ci_high numeric, computed_at |

### `votes` (FR-VOTE)
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| event_id | uuid FK | |
| submission_id | uuid FK | |
| voter_id | text | authenticated user id, or a signed anonymous ballot id for `open_link`/`email_gated` modes |
| votes_cast | int default 1 | for quadratic voting, this is *n* |
| cost_paid | numeric | √n under quadratic mode, else 1 |
| ip_hash | text | abuse detection, never raw IP |
| created_at | timestamptz | |

Unique `(event_id, submission_id, voter_id)` — one ballot entry per voter per submission; changing a vote updates this row, doesn't insert a new one.

### `comments`
| id, submission_id FK, author_label text, author_user_id FK nullable, body text, hidden_at timestamptz nullable, hidden_by_user_id FK nullable, created_at |

### `audit_log_entries` (FR-ABUSE-05, NFR-AUDIT-02)
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| event_id | uuid FK nullable | null for instance-level actions |
| actor_user_id | uuid FK nullable | null for unauthenticated/system actions |
| action | text | e.g. `score.submit`, `result.publish`, `export.csv` |
| resource_type, resource_id | text | |
| metadata | jsonb | |
| prev_hash | text | hash of the previous entry (chain) |
| entry_hash | text | hash of this entry's content + prev_hash |
| created_at | timestamptz | |

No `updated_at`, no delete path exists anywhere in the API for this table — enforced by omission and by a database-level `REVOKE UPDATE, DELETE` on the table's role grant.

### `certificates` (FR-CERT-01)
| id, event_id FK, recipient_user_id FK, type enum(`participation`,`winner`,`judge`), pdf_object_key text, issued_at |

### `judge_participation_records` (FR-CERT-02)
| id, event_id FK, judge_user_id FK, payload jsonb, signature text, public_key_id text, issued_at |

### `webhooks` / `webhook_deliveries` (FR-API-03)
`webhooks`: id, event_id FK, target_url, secret, subscribed_events text[], is_active, created_at
`webhook_deliveries`: id, webhook_id FK, event_type, payload jsonb, status enum(`pending`,`succeeded`,`failed`), attempt_count, last_attempt_at, response_code

## 3. Import / Export Paths (FR-BULK, NFR-PORT-01)

- **CSV export**, per entity listed in FR-EXP-01, column-for-column mirroring the table specs above (joined/denormalized where useful, e.g. scores export includes submission name and judge email).
- **CSV import** for registrations/teams/submissions: documented column schema, validated row-by-row, partial success with a per-row error report (FR-BULK-01) — never all-or-nothing.
- **Full-event archive export** (FR-BULK-02): a single JSON document (or zip of JSON + assets) containing every entity scoped to one `event_id` with relationships intact by id, sufficient to reconstruct the event via the same import path on another HackPulse instance. This is the literal migration-path-out requirement — it is tested by round-tripping export → import → diff.

## 4. Indexing Notes

- `submissions(track_id, status)` — gallery listing and judging pool queries.
- `judge_assignments(judge_user_id, status)` — "my queue" and dashboard progress queries.
- `scores(rubric_id, status)` partial index `where status = 'submitted'` — normalization computation reads only submitted scores.
- `audit_log_entries(event_id, created_at)` — chronological audit reads.
- `votes(event_id, submission_id)` — tally computation.
