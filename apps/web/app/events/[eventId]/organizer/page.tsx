"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import type { Track } from "@hackpulse/shared";
import { api, ApiError } from "../../../../lib/api";

interface Progress {
  byJudge: { judgeUserId: string; total: number; completed: number }[];
  bySubmission: { submissionId: string; assigned: number; completed: number }[];
}

export default function OrganizerPage() {
  const { eventId } = useParams<{ eventId: string }>();
  const [tracks, setTracks] = useState<Track[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [trackName, setTrackName] = useState("");
  const [judgeEmail, setJudgeEmail] = useState("");
  const [judgeTrackId, setJudgeTrackId] = useState("");
  const [assignTrackId, setAssignTrackId] = useState("");
  const [minJudges, setMinJudges] = useState(2);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadTracks = () => api.get<Track[]>(`/events/${eventId}/tracks`).then(setTracks).catch(() => {});
  const loadProgress = () =>
    api
      .get<Progress>(`/events/${eventId}/judging/progress`)
      .then(setProgress)
      .catch(() => {});

  useEffect(() => {
    loadTracks();
    loadProgress();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId]);

  async function run(action: () => Promise<unknown>, successMessage: string) {
    setError(null);
    setStatus(null);
    try {
      await action();
      setStatus(successMessage);
      loadTracks();
      loadProgress();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
    }
  }

  return (
    <div className="space-y-10">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Organizer dashboard</h1>
        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
        {status && <p className="mt-2 text-sm text-green-700">{status}</p>}
      </div>

      <section>
        <h2 className="text-lg font-semibold text-gray-900">Judging progress</h2>
        {!progress ? (
          <p className="mt-2 text-sm text-gray-500">Loading…</p>
        ) : progress.byJudge.length === 0 ? (
          <p className="mt-2 text-sm text-gray-500">No assignments yet.</p>
        ) : (
          <table className="mt-3 w-full max-w-lg text-sm">
            <thead>
              <tr className="text-left text-gray-500">
                <th className="pb-1">Judge</th>
                <th className="pb-1">Completed</th>
              </tr>
            </thead>
            <tbody>
              {progress.byJudge.map((j) => (
                <tr key={j.judgeUserId} className="border-t border-gray-100">
                  <td className="py-1 font-mono text-xs">{j.judgeUserId}</td>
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
          <h2 className="text-lg font-semibold text-gray-900">Add a track</h2>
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
              value={trackName}
              onChange={(e) => setTrackName(e.target.value)}
              className="flex-1 rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
            <button className="rounded-md bg-accent px-4 py-2 text-sm text-white hover:bg-accent-dark">
              Add
            </button>
          </form>
          <ul className="mt-3 space-y-1 text-sm text-gray-600">
            {tracks.map((t) => (
              <li key={t.id}>{t.name}</li>
            ))}
          </ul>
        </div>

        <div>
          <h2 className="text-lg font-semibold text-gray-900">Invite a judge</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(
                () =>
                  api.post(`/events/${eventId}/judges`, {
                    email: judgeEmail,
                    trackIds: judgeTrackId ? [judgeTrackId] : [],
                  }),
                `Invited ${judgeEmail}.`,
              );
            }}
            className="mt-3 space-y-2"
          >
            <input
              required
              type="email"
              placeholder="Judge's email (must already have an account)"
              value={judgeEmail}
              onChange={(e) => setJudgeEmail(e.target.value)}
              className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
            <select
              required
              value={judgeTrackId}
              onChange={(e) => setJudgeTrackId(e.target.value)}
              className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            >
              <option value="" disabled>
                Scope to track
              </option>
              {tracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <button className="rounded-md bg-accent px-4 py-2 text-sm text-white hover:bg-accent-dark">
              Invite
            </button>
          </form>
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-gray-900">Assign judges (algorithmic)</h2>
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
            <label className="block text-xs text-gray-500">Track</label>
            <select
              required
              value={assignTrackId}
              onChange={(e) => setAssignTrackId(e.target.value)}
              className="mt-1 rounded-md border border-gray-300 px-3 py-2 text-sm"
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
            <label className="block text-xs text-gray-500">Min judges/submission</label>
            <input
              type="number"
              min={1}
              value={minJudges}
              onChange={(e) => setMinJudges(Number(e.target.value))}
              className="mt-1 w-24 rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <button className="rounded-md bg-accent px-4 py-2 text-sm text-white hover:bg-accent-dark">
            Assign
          </button>
        </form>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-gray-900">Results</h2>
        <button
          onClick={() => run(() => api.post(`/events/${eventId}/results/publish`), "Results published.")}
          className="mt-3 rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-800"
        >
          Publish results
        </button>
        <p className="mt-2 text-xs text-gray-500">
          Scores and vote tallies stay hidden from everyone but organizers until this is clicked.
        </p>
      </section>
    </div>
  );
}
