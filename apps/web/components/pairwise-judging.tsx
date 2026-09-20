"use client";

import type { Submission, Track } from "@hackpulse/shared";
import { useEffect, useState } from "react";

import { api, ApiError } from "../lib/api";
import { LoadingState, ThumbnailOrInitials } from "./ui";

interface PairwisePair {
  submissionA: Submission;
  submissionB: Submission;
}

// Pairwise Mode bonus (FR-PAIR) — the judge-facing half of Bradley-Terry
// comparison judging. Found live: PairwiseService and bradley-terry.ts
// were fully implemented and tested (GET .../pairwise/next, POST
// .../pairwise/compare, the MM solver, bootstrap CIs), but nothing in the
// UI ever called either endpoint — a judge assigned to a pairwise-mode
// event had no way to actually do the "which is better" comparison the
// whole feature is built around, only raw API access did. This is that
// missing piece: pick a track (a judge scoped to more than one sees a
// picker), see two submissions, pick the better one or call it a tie,
// then immediately see the next pair — same rhythm as Gavel's own judge UI.
export function PairwiseJudging({ eventId, tracks }: { eventId: string; tracks: Track[] }) {
  const [trackId, setTrackId] = useState(tracks[0]?.id ?? "");
  const [pair, setPair] = useState<PairwisePair | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [comparedCount, setComparedCount] = useState(0);

  const loadNext = (forTrackId: string) => {
    if (!forTrackId) {
      return;
    }
    setError(null);
    setPair(null);
    api
      .get<PairwisePair>(`/events/${eventId}/pairwise/next?trackId=${forTrackId}`)
      .then(setPair)
      .catch((e) => {
        setError(e instanceof ApiError ? e.message : "Failed to load a pair to compare");
      });
  };

  useEffect(() => {
    loadNext(trackId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackId]);

  async function vote(winner: "a" | "b" | "tie") {
    if (!pair || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.post(`/events/${eventId}/pairwise/compare`, {
        trackId,
        submissionA: pair.submissionA.id,
        submissionB: pair.submissionB.id,
        winner,
      });
      setComparedCount((n) => n + 1);
      loadNext(trackId);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed to record that comparison");
    } finally {
      setBusy(false);
    }
  }

  if (tracks.length === 0) {
    return (
      <p className="text-sm leading-relaxed text-muted">No tracks configured for this event yet.</p>
    );
  }

  return (
    <div className="max-w-3xl">
      <h1 className="text-h1 font-semibold text-ink">Pairwise comparison</h1>
      <p className="mt-1 text-sm leading-relaxed text-muted">
        Pick whichever project is better. There&rsquo;s no absolute score to get right here — just
        keep comparing and a ranking builds itself from your choices.
      </p>

      {tracks.length > 1 && (
        <div className="mt-4">
          <label className="block text-xs font-medium tracking-wide text-ink">Track</label>
          <select
            data-testid="pairwise-track-select"
            value={trackId}
            onChange={(e) => setTrackId(e.target.value)}
            className="mt-1 rounded-md border border-line px-3 py-2 text-sm"
          >
            {tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <p className="mt-3 text-xs leading-normal text-muted" data-testid="pairwise-compared-count">
        {comparedCount} comparison{comparedCount === 1 ? "" : "s"} made this session.
      </p>

      {error && (
        <p data-testid="pairwise-error" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}

      {!pair ? (
        !error && <LoadingState className="mt-4" />
      ) : (
        <>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {(
              [
                ["a", pair.submissionA],
                ["b", pair.submissionB],
              ] as const
            ).map(([side, sub]) => (
              <div key={sub.id} className="overflow-hidden rounded-xl border border-line">
                <div className="h-32">
                  <ThumbnailOrInitials thumbnailUrl={sub.thumbnailUrl} name={sub.name} />
                </div>
                <div className="p-4">
                  <div className="font-semibold text-ink">{sub.name}</div>
                  {sub.tagline && (
                    <p className="mt-1 text-sm leading-relaxed text-muted">{sub.tagline}</p>
                  )}
                  <button
                    disabled={busy}
                    data-testid={`pairwise-pick-${side}`}
                    onClick={() => vote(side)}
                    className="mt-3 w-full rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-dark disabled:opacity-50"
                  >
                    This one is better
                  </button>
                </div>
              </div>
            ))}
          </div>

          <button
            disabled={busy}
            data-testid="pairwise-tie"
            onClick={() => vote("tie")}
            className="mt-4 w-full rounded-md border border-line px-4 py-2 text-sm font-medium hover:bg-surface-alt disabled:opacity-50 sm:w-auto"
          >
            Can&rsquo;t tell / tie
          </button>
        </>
      )}
    </div>
  );
}
