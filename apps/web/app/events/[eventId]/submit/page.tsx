"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import type { Submission, Track } from "@hackpulse/shared";
import { api, ApiError } from "../../../../lib/api";

export default function SubmitPage() {
  const { eventId } = useParams<{ eventId: string }>();
  const [tracks, setTracks] = useState<Track[]>([]);
  const [existing, setExisting] = useState<Submission | null>(null);
  const [form, setForm] = useState({
    name: "",
    trackId: "",
    tagline: "",
    description: "",
    repoUrl: "",
    liveUrl: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<Track[]>(`/events/${eventId}/tracks`).then(setTracks).catch(() => {});
    api
      .get<Submission[]>(`/events/${eventId}/submissions/mine`)
      .then((subs) => {
        const first = subs[0];
        if (first) {
          setExisting(first);
          setForm({
            name: first.name,
            trackId: first.trackId,
            tagline: first.tagline,
            description: first.description,
            repoUrl: first.repoUrl ?? "",
            liveUrl: first.liveUrl ?? "",
          });
        }
      })
      .catch(() => {});
  }, [eventId]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (existing) {
        const updated = await api.patch<Submission>(`/submissions/${existing.id}`, {
          name: form.name,
          tagline: form.tagline,
          description: form.description,
          repoUrl: form.repoUrl || null,
          liveUrl: form.liveUrl || null,
        });
        setExisting(updated);
        setMessage("Draft saved.");
      } else {
        const created = await api.post<Submission>(`/events/${eventId}/submissions`, {
          name: form.name,
          trackId: form.trackId,
          tagline: form.tagline,
          description: form.description,
          repoUrl: form.repoUrl || null,
          liveUrl: form.liveUrl || null,
        });
        setExisting(created);
        setMessage("Draft created.");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save");
    } finally {
      setBusy(false);
    }
  }

  async function submitFinal() {
    if (!existing) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.post<Submission>(`/submissions/${existing.id}/submit`);
      setExisting(updated);
      setMessage("Submitted! Your project is locked in for judging.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to submit");
    } finally {
      setBusy(false);
    }
  }

  const locked = existing?.status === "submitted";

  return (
    <div className="max-w-xl">
      <h1 className="text-xl font-bold text-gray-900">
        {existing ? "Your submission" : "Submit a project"}
      </h1>
      {locked && (
        <p className="mt-2 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">
          Submitted — this project can no longer be edited.
        </p>
      )}

      <form onSubmit={save} className="mt-6 space-y-4">
        <div>
          <label className="block text-sm font-medium text-gray-700">Project name</label>
          <input
            required
            disabled={locked}
            data-testid="submission-name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm disabled:bg-gray-100"
          />
        </div>
        {!existing && (
          <div>
            <label className="block text-sm font-medium text-gray-700">Track</label>
            <select
              required
              data-testid="submission-track"
              value={form.trackId}
              onChange={(e) => setForm({ ...form, trackId: e.target.value })}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            >
              <option value="" disabled>
                Choose a track
              </option>
              {tracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="block text-sm font-medium text-gray-700">Tagline</label>
          <input
            disabled={locked}
            data-testid="submission-tagline"
            value={form.tagline}
            onChange={(e) => setForm({ ...form, tagline: e.target.value })}
            className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm disabled:bg-gray-100"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700">Description</label>
          <textarea
            disabled={locked}
            rows={4}
            data-testid="submission-description"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm disabled:bg-gray-100"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700">Repository URL</label>
          <input
            disabled={locked}
            data-testid="submission-repo-url"
            value={form.repoUrl}
            onChange={(e) => setForm({ ...form, repoUrl: e.target.value })}
            className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm disabled:bg-gray-100"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700">Live / demo URL</label>
          <input
            disabled={locked}
            data-testid="submission-live-url"
            value={form.liveUrl}
            onChange={(e) => setForm({ ...form, liveUrl: e.target.value })}
            className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm disabled:bg-gray-100"
          />
        </div>

        {error && <p data-testid="submission-error" className="text-sm text-red-600">{error}</p>}
        {message && <p data-testid="submission-message" className="text-sm text-green-700">{message}</p>}

        {!locked && (
          <div className="flex gap-3">
            <button
              type="submit"
              disabled={busy}
              data-testid="submission-save-draft"
              className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50"
            >
              Save draft
            </button>
            {existing && (
              <button
                type="button"
                disabled={busy}
                onClick={submitFinal}
                data-testid="submission-submit-final"
                className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-dark disabled:opacity-50"
              >
                Submit for judging
              </button>
            )}
          </div>
        )}
      </form>
    </div>
  );
}
