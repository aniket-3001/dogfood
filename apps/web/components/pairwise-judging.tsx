"use client";

import type { Submission, Track } from "@hackpulse/shared";
import { useEffect, useState } from "react";

import { api, ApiError } from "../lib/api";
import { LoadingState, TagPill, ThumbnailOrInitials } from "./ui";

interface PairwisePair {
  submissionA: Submission;
  submissionB: Submission;
}

// Judge-facing UI for pairwise mode (FR-PAIR): pick a track, compare two
// submissions, then immediately see the next pair, same rhythm as Gavel.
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
          {/* Found live: this card only ever showed name/tagline -- no
              description, tags, or links, so a judge had no real way to
              actually review either project before picking one (the same
              gap rubric-mode judging fixed a while ago; the fix was never
              mirrored here when this component was built). Each card is a
              flex column with the pick button pinned to the bottom
              (mt-auto) rather than immediately after the tagline, so two
              cards with different amounts of content -- and now there's
              more of it -- don't leave the buttons sitting at different
              heights next to each other; the grid's default row-stretch
              plus h-full on each card is what makes that alignment work
              even when one project has much more to show than the other. */}
          <div className="mt-4 grid items-stretch gap-4 sm:grid-cols-2">
            {(
              [
                ["a", pair.submissionA],
                ["b", pair.submissionB],
              ] as const
            ).map(([side, sub]) => (
              <div
                key={sub.id}
                className="flex h-full flex-col overflow-hidden rounded-xl border border-line"
              >
                <div className="h-32 shrink-0">
                  <ThumbnailOrInitials thumbnailUrl={sub.thumbnailUrl} name={sub.name} />
                </div>
                <div className="flex flex-1 flex-col p-4">
                  <div className="font-semibold text-ink">{sub.name}</div>
                  {sub.tagline && (
                    <p className="mt-1 text-sm leading-relaxed text-muted">{sub.tagline}</p>
                  )}
                  {sub.description && (
                    <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-muted">
                      {sub.description}
                    </p>
                  )}
                  {sub.techTags.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {sub.techTags.map((t) => (
                        <TagPill key={t}>{t}</TagPill>
                      ))}
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap gap-3 text-xs">
                    {sub.repoUrl && (
                      <a
                        href={sub.repoUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-accent hover:underline"
                      >
                        Repository →
                      </a>
                    )}
                    {sub.liveUrl && (
                      <a
                        href={sub.liveUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-accent hover:underline"
                      >
                        Live demo →
                      </a>
                    )}
                    {sub.demoVideoUrl && (
                      <a
                        href={sub.demoVideoUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-accent hover:underline"
                      >
                        Demo video →
                      </a>
                    )}
                  </div>
                  <button
                    disabled={busy}
                    data-testid={`pairwise-pick-${side}`}
                    onClick={() => vote(side)}
                    className="mt-auto w-full rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-dark disabled:opacity-50"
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
