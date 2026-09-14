"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import type { Event, Prize, Track } from "@hackpulse/shared";
import { api, ApiError } from "../../../../lib/api";
import { Avatar } from "../../../../components/ui";

const EVENT_STATUSES = [
  "draft",
  "registration_open",
  "submissions_open",
  "judging",
  "results_published",
  "archived",
] as const;
const GALLERY_VISIBILITIES = ["open", "participants_only", "hidden"] as const;
const VOTING_MODES = ["disabled", "single_vote", "quadratic"] as const;
const VOTING_ACCESS_LEVELS = ["open_link", "email_gated", "authenticated"] as const;

// Shortcuts only — never inserted automatically. An organizer can add any
// of these with one click, or ignore them entirely and type a custom
// track name; nothing here is forced onto an event.
const SUGGESTED_TRACKS = [
  "AI/ML",
  "Web & Mobile",
  "Blockchain/Web3",
  "Health Tech",
  "FinTech",
  "Sustainability",
  "Hardware/IoT",
  "Gaming",
  "Open Innovation",
  "Social Good",
];

interface Progress {
  byJudge: { judgeUserId: string; judgeName: string; total: number; completed: number }[];
  bySubmission: { submissionId: string; assigned: number; completed: number }[];
}

interface CriterionDraft {
  name: string;
  weight: number;
}

export default function OrganizerPage() {
  const { eventId } = useParams<{ eventId: string }>();
  const [tracks, setTracks] = useState<Track[]>([]);
  const [prizes, setPrizes] = useState<Prize[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [trackName, setTrackName] = useState("");
  const [prizeName, setPrizeName] = useState("");
  const [prizeTrackId, setPrizeTrackId] = useState("");
  const [judgeEmail, setJudgeEmail] = useState("");
  const [judgeTrackIds, setJudgeTrackIds] = useState<string[]>([]);
  const [assignTrackId, setAssignTrackId] = useState("");
  const [minJudges, setMinJudges] = useState(2);
  const [rubricName, setRubricName] = useState("Main Rubric");
  const [rubricTrackId, setRubricTrackId] = useState("");
  const [criteria, setCriteria] = useState<CriterionDraft[]>([
    { name: "Technical Execution", weight: 0.5 },
    { name: "Innovation", weight: 0.3 },
    { name: "Presentation", weight: 0.2 },
  ]);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [event, setEvent] = useState<Event | null>(null);

  const loadTracks = () => api.get<Track[]>(`/events/${eventId}/tracks`).then(setTracks).catch(() => {});
  const loadPrizes = () => api.get<Prize[]>(`/events/${eventId}/prizes`).then(setPrizes).catch(() => {});
  const loadProgress = () =>
    api
      .get<Progress>(`/events/${eventId}/judging/progress`)
      .then(setProgress)
      .catch(() => {});
  const loadEvent = () => api.get<Event>(`/events/${eventId}`).then(setEvent).catch(() => {});

  useEffect(() => {
    loadTracks();
    loadPrizes();
    loadProgress();
    loadEvent();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId]);

  async function run(action: () => Promise<unknown>, successMessage: string) {
    setError(null);
    setStatus(null);
    try {
      await action();
      setStatus(successMessage);
      loadTracks();
      loadPrizes();
      loadProgress();
      loadEvent();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
    }
  }

  return (
    <div className="space-y-10">
      <div>
        <h1 className="text-2xl font-bold text-ink">Organizer dashboard</h1>
        {error && <p data-testid="dashboard-error" className="mt-2 text-sm text-danger">{error}</p>}
        {status && <p data-testid="dashboard-status" className="mt-2 text-sm text-success">{status}</p>}
      </div>

      <section>
        <h2 className="text-lg font-semibold text-ink">Event settings</h2>
        <p className="mt-1 text-xs text-muted">
          A new event starts as a hidden draft. Move it to a later status (and open the gallery /
          enable voting) once you&rsquo;re ready for participants and visitors to see it.
        </p>
        {!event ? (
          <p className="mt-2 text-sm text-muted">Loading…</p>
        ) : (
          <div className="mt-3 flex max-w-lg flex-wrap gap-3">
            <div>
              <label className="block text-xs text-muted">Status</label>
              <select
                data-testid="event-status-select"
                value={event.status}
                onChange={(e) =>
                  run(
                    () => api.patch(`/events/${eventId}`, { status: e.target.value }),
                    `Event status set to "${e.target.value}".`,
                  )
                }
                className="mt-1 rounded-md border border-line px-3 py-2 text-sm"
              >
                {EVENT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s.replace("_", " ")}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-muted">Gallery visibility</label>
              <select
                data-testid="event-gallery-select"
                value={event.galleryVisibility}
                onChange={(e) =>
                  run(
                    () => api.patch(`/events/${eventId}`, { galleryVisibility: e.target.value }),
                    `Gallery visibility set to "${e.target.value}".`,
                  )
                }
                className="mt-1 rounded-md border border-line px-3 py-2 text-sm"
              >
                {GALLERY_VISIBILITIES.map((v) => (
                  <option key={v} value={v}>
                    {v.replace("_", " ")}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-muted">Voting mode</label>
              <select
                data-testid="event-voting-select"
                value={event.votingMode}
                onChange={(e) =>
                  run(
                    () => api.patch(`/events/${eventId}`, { votingMode: e.target.value }),
                    `Voting mode set to "${e.target.value}".`,
                  )
                }
                className="mt-1 rounded-md border border-line px-3 py-2 text-sm"
              >
                {VOTING_MODES.map((v) => (
                  <option key={v} value={v}>
                    {v.replace("_", " ")}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-muted">Voting access</label>
              <select
                data-testid="event-voting-access-select"
                value={event.votingAccess}
                onChange={(e) =>
                  run(
                    () => api.patch(`/events/${eventId}`, { votingAccess: e.target.value }),
                    `Voting access set to "${e.target.value}".`,
                  )
                }
                className="mt-1 rounded-md border border-line px-3 py-2 text-sm"
              >
                {VOTING_ACCESS_LEVELS.map((v) => (
                  <option key={v} value={v}>
                    {v.replace("_", " ")}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </section>

      <section>
        <h2 className="text-lg font-semibold text-ink">Judging progress</h2>
        {!progress ? (
          <p className="mt-2 text-sm text-muted">Loading…</p>
        ) : progress.byJudge.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No assignments yet.</p>
        ) : (
          <table className="mt-3 w-full max-w-lg text-sm">
            <thead>
              <tr className="text-left text-muted">
                <th className="pb-1">Judge</th>
                <th className="pb-1">Completed</th>
              </tr>
            </thead>
            <tbody>
              {progress.byJudge.map((j) => (
                <tr key={j.judgeUserId} className="border-t border-line">
                  <td className="py-1">
                    <span className="flex items-center gap-2">
                      <Avatar name={j.judgeName} size={20} />
                      {j.judgeName}
                    </span>
                  </td>
                  <td className="py-1">
                    {j.completed} / {j.total}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="grid gap-8 sm:grid-cols-2">
        <div>
          <h2 className="text-lg font-semibold text-ink">Add a track</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(
                () => api.post(`/events/${eventId}/tracks`, { name: trackName }),
                `Track "${trackName}" created.`,
              ).then(() => setTrackName(""));
            }}
            className="mt-3 flex gap-2"
          >
            <input
              required
              placeholder="Track name"
              data-testid="track-name"
              value={trackName}
              onChange={(e) => setTrackName(e.target.value)}
              className="flex-1 rounded-md border border-line px-3 py-2 text-sm"
            />
            <button type="submit" data-testid="track-add-submit" className="rounded-md bg-accent px-4 py-2 text-sm text-white hover:bg-accent-dark">
              Add
            </button>
          </form>

          {SUGGESTED_TRACKS.some((s) => !tracks.some((t) => t.name === s)) && (
            <div className="mt-3">
              <p className="text-xs text-muted">Common tracks — click to add:</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {SUGGESTED_TRACKS.filter((s) => !tracks.some((t) => t.name === s)).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => run(() => api.post(`/events/${eventId}/tracks`, { name: s }), `Track "${s}" created.`)}
                    className="rounded-full border border-line bg-surface px-2.5 py-1 text-xs text-muted hover:border-accent hover:text-accent"
                  >
                    + {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          <ul data-testid="track-list" className="mt-3 space-y-1 text-sm text-muted">
            {tracks.map((t) => (
              <li key={t.id}>{t.name}</li>
            ))}
          </ul>
        </div>

        <div>
          <h2 className="text-lg font-semibold text-ink">Invite a judge</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(
                () =>
                  api.post(`/events/${eventId}/judges`, {
                    email: judgeEmail,
                    trackIds: judgeTrackIds,
                  }),
                `Invited ${judgeEmail}.`,
              );
              setJudgeTrackIds([]);
            }}
            className="mt-3 space-y-2"
          >
            <input
              required
              type="email"
              placeholder="Judge's email (must already have an account)"
              data-testid="judge-email"
              value={judgeEmail}
              onChange={(e) => setJudgeEmail(e.target.value)}
              className="w-full rounded-md border border-line px-3 py-2 text-sm"
            />
            <div>
              <p className="text-xs text-muted">
                Scope to track{tracks.length > 1 ? "s (a judge may cover more than one)" : ""}
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5" data-testid="judge-track-checkboxes">
                {tracks.map((t) => {
                  const checked = judgeTrackIds.includes(t.id);
                  return (
                    <label
                      key={t.id}
                      className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs ${
                        checked ? "border-accent bg-accent-soft text-accent-dark" : "border-line text-muted"
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={checked}
                        onChange={() =>
                          setJudgeTrackIds((prev) =>
                            checked ? prev.filter((id) => id !== t.id) : [...prev, t.id],
                          )
                        }
                      />
                      {t.name}
                    </label>
                  );
                })}
              </div>
              {tracks.length === 0 && <p className="mt-1 text-xs text-muted">Add a track first.</p>}
            </div>
            <button
              type="submit"
              disabled={judgeTrackIds.length === 0}
              data-testid="judge-invite-submit"
              className="rounded-md bg-accent px-4 py-2 text-sm text-white hover:bg-accent-dark disabled:opacity-50"
            >
              Invite
            </button>
          </form>
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-ink">Prizes</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => api.post(`/events/${eventId}/prizes`, { name: prizeName, trackId: prizeTrackId || null }),
              `Prize "${prizeName}" added.`,
            );
            setPrizeName("");
          }}
          className="mt-3 flex flex-wrap items-end gap-3"
        >
          <div>
            <label className="block text-xs text-muted">Prize name</label>
            <input
              required
              placeholder="e.g. Best AI/ML Hack"
              data-testid="prize-name"
              value={prizeName}
              onChange={(e) => setPrizeName(e.target.value)}
              className="mt-1 rounded-md border border-line px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-muted">Track</label>
            <select
              data-testid="prize-track-select"
              value={prizeTrackId}
              onChange={(e) => setPrizeTrackId(e.target.value)}
              className="mt-1 rounded-md border border-line px-3 py-2 text-sm"
            >
              <option value="">Overall (event-wide)</option>
              {tracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" data-testid="prize-add-submit" className="rounded-md bg-accent px-4 py-2 text-sm text-white hover:bg-accent-dark">
            Add
          </button>
        </form>
        <ul data-testid="prize-list" className="mt-3 space-y-1 text-sm text-muted">
          {prizes.map((p) => (
            <li key={p.id}>
              {p.name}
              {p.trackId ? ` (${tracks.find((t) => t.id === p.trackId)?.name ?? "track"})` : " (overall)"}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-ink">Create a rubric</h2>
        <p className="mt-1 text-xs text-muted">
          Criterion weights must sum to 1.0. Leave track blank for an event-wide rubric.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                api.post(`/events/${eventId}/judging/rubrics`, {
                  name: rubricName,
                  trackId: rubricTrackId || null,
                  criteria: criteria.map((c, i) => ({ name: c.name, description: "", weight: c.weight })),
                }),
              `Rubric "${rubricName}" created.`,
            );
          }}
          className="mt-3 max-w-lg space-y-3"
        >
          <input
            required
            placeholder="Rubric name"
            data-testid="rubric-name"
            value={rubricName}
            onChange={(e) => setRubricName(e.target.value)}
            className="w-full rounded-md border border-line px-3 py-2 text-sm"
          />
          <select
            data-testid="rubric-track-select"
            value={rubricTrackId}
            onChange={(e) => setRubricTrackId(e.target.value)}
            className="w-full rounded-md border border-line px-3 py-2 text-sm"
          >
            <option value="">All tracks (event-wide)</option>
            {tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>

          {criteria.map((c, i) => (
            <div key={i} className="flex gap-2">
              <input
                required
                placeholder="Criterion name"
                data-testid={`rubric-criterion-name-${i}`}
                value={c.name}
                onChange={(e) => {
                  const next = [...criteria];
                  next[i] = { ...next[i], name: e.target.value };
                  setCriteria(next);
                }}
                className="flex-1 rounded-md border border-line px-3 py-2 text-sm"
              />
              <input
                required
                type="number"
                step="0.05"
                min="0"
                max="1"
                data-testid={`rubric-criterion-weight-${i}`}
                value={c.weight}
                onChange={(e) => {
                  // Clamped here, not just constrained by the backend: a
                  // weight above 1 or below 0 is nonsensical (a criterion
                  // worth more than the whole rubric, or a negative
                  // weight), so it's corrected the moment it's typed
                  // rather than left to round-trip to the API and back
                  // as an error. The API still enforces the same bound
                  // independently — see RubricCriterionInput — since a
                  // request can always be sent directly, bypassing this
                  // form entirely.
                  const raw = Number(e.target.value);
                  const clamped = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
                  const next = [...criteria];
                  next[i] = { ...next[i], weight: clamped };
                  setCriteria(next);
                }}
                className="w-24 rounded-md border border-line px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={() => setCriteria(criteria.filter((_, j) => j !== i))}
                className="rounded-md border border-line px-2 text-sm text-muted hover:bg-surface-alt"
              >
                ✕
              </button>
            </div>
          ))}
          {(() => {
            const totalWeight = criteria.reduce((s, c) => s + c.weight, 0);
            const weightValid = Math.abs(totalWeight - 1) < 0.001;
            const namesValid = criteria.length > 0 && criteria.every((c) => c.name.trim().length > 0);
            return (
              <>
                <div className="flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => setCriteria([...criteria, { name: "", weight: 0 }])}
                    className="text-accent hover:underline"
                  >
                    + Add criterion
                  </button>
                  <span className={weightValid ? "text-success" : "text-danger"}>
                    Total weight: {totalWeight.toFixed(2)} (must be 1.00)
                  </span>
                </div>
                <button
                  type="submit"
                  disabled={!weightValid || !namesValid}
                  data-testid="rubric-create-submit"
                  className="rounded-md bg-accent px-4 py-2 text-sm text-white hover:bg-accent-dark disabled:opacity-50"
                >
                  Create rubric
                </button>
              </>
            );
          })()}
        </form>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-ink">Assign judges (algorithmic)</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                api.post(`/events/${eventId}/judging/assignments`, {
                  strategy: "algorithmic",
                  trackId: assignTrackId,
                  minJudgesPerSubmission: minJudges,
                }),
              "Assignments created.",
            );
          }}
          className="mt-3 flex flex-wrap items-end gap-3"
        >
          <div>
            <label className="block text-xs text-muted">Track</label>
            <select
              required
              data-testid="assign-track-select"
              value={assignTrackId}
              onChange={(e) => setAssignTrackId(e.target.value)}
              className="mt-1 rounded-md border border-line px-3 py-2 text-sm"
            >
              <option value="" disabled>
                Choose
              </option>
              {tracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-muted">Min judges/submission</label>
            <input
              type="number"
              min={1}
              step={1}
              data-testid="assign-min-judges"
              value={minJudges}
              onChange={(e) => {
                const raw = Math.floor(Number(e.target.value));
                setMinJudges(Number.isFinite(raw) ? Math.max(1, raw) : 1);
              }}
              className="mt-1 w-24 rounded-md border border-line px-3 py-2 text-sm"
            />
          </div>
          <button type="submit" data-testid="assign-submit" className="rounded-md bg-accent px-4 py-2 text-sm text-white hover:bg-accent-dark">
            Assign
          </button>
        </form>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-ink">Results</h2>
        <div className="mt-3 flex gap-3">
          <button
            data-testid="publish-results"
            onClick={() => run(() => api.post(`/events/${eventId}/results/publish`), "Results published.")}
            className="rounded-md bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink/90"
          >
            Publish results
          </button>
          <a
            href={`/events/${eventId}/results`}
            data-testid="view-results-link"
            className="rounded-md border border-line px-4 py-2 text-sm font-medium hover:bg-surface-alt"
          >
            View results
          </a>
        </div>
        <p className="mt-2 text-xs text-muted">
          Scores and vote tallies stay hidden from everyone but organizers until &ldquo;Publish
          results&rdquo; is clicked.
        </p>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-ink">Duplicate submissions</h2>
        <DuplicatesReport eventId={eventId} />
      </section>
    </div>
  );
}

function DuplicatesReport({ eventId }: { eventId: string }) {
  const [groups, setGroups] = useState<{ contentHash: string; submissions: { id: string; name: string }[] }[] | null>(
    null,
  );

  useEffect(() => {
    api
      .get<typeof groups>(`/events/${eventId}/submissions/duplicates`)
      .then(setGroups)
      .catch(() => setGroups([]));
  }, [eventId]);

  if (!groups) return <p className="mt-2 text-sm text-muted">Loading…</p>;
  if (groups.length === 0) return <p className="mt-2 text-sm text-muted">No likely duplicates detected.</p>;

  return (
    <ul className="mt-3 space-y-2 text-sm">
      {groups.map((g) => (
        <li key={g.contentHash} className="rounded-md border border-warning/30 bg-warning-soft p-3">
          {g.submissions.map((s) => s.name).join(" ≈ ")}
        </li>
      ))}
    </ul>
  );
}
