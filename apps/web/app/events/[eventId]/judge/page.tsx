"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import type { Rubric, RubricCriterion, Submission } from "@hackpulse/shared";
import { api, ApiError } from "../../../../lib/api";

interface QueueEntry {
  assignment: { id: string; status: string; submissionId: string };
  submission: Submission;
}

type RubricWithCriteria = Rubric & { criteria: RubricCriterion[] };

export default function JudgePage() {
  const { eventId } = useParams<{ eventId: string }>();
  const [queue, setQueue] = useState<QueueEntry[] | null>(null);
  const [rubrics, setRubrics] = useState<RubricWithCriteria[]>([]);
  const [active, setActive] = useState<QueueEntry | null>(null);
  const [values, setValues] = useState<Record<string, number>>({});
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadQueue = () => {
    api
      .get<QueueEntry[]>(`/events/${eventId}/judging/queue`)
      .then(setQueue)
      .catch((e) => setError(e instanceof ApiError ? e.message : "Failed to load queue"));
  };

  useEffect(() => {
    loadQueue();
    api
      .get<RubricWithCriteria[]>(`/events/${eventId}/judging/rubrics`)
      .then(setRubrics)
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId]);

  function rubricFor(submission: Submission): RubricWithCriteria | undefined {
    return (
      rubrics.find((r) => r.trackId === submission.trackId) ?? rubrics.find((r) => r.trackId === null)
    );
  }

  function openEntry(entry: QueueEntry) {
    setActive(entry);
    setValues({});
    setFeedback("");
    setMessage(null);
    setError(null);
  }

  async function submitScore(rubric: RubricWithCriteria, isFinal: boolean) {
    if (!active) return;
    setBusy(true);
    setError(null);
    try {
      const criterionScores = rubric.criteria.map((c) => ({
        rubricCriterionId: c.id,
        value: values[c.id] ?? rubric.scaleMin,
      }));
      await api.put(`/judging/scores/${active.assignment.id}`, {
        overallFeedback: feedback || null,
        criterionScores,
      });
      if (isFinal) {
        await api.post(`/judging/scores/${active.assignment.id}/submit`);
        setMessage("Score submitted.");
      } else {
        setMessage("Draft saved.");
      }
      loadQueue();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save score");
    } finally {
      setBusy(false);
    }
  }

  if (error && !queue) return <p className="text-sm text-red-600">{error}</p>;
  if (!queue) return <p className="text-sm text-gray-500">Loading…</p>;

  if (active) {
    const rubric = rubricFor(active.submission);
    return (
      <div className="max-w-xl">
        <button onClick={() => setActive(null)} className="text-sm text-accent hover:underline">
          ← Back to queue
        </button>
        <h1 className="mt-2 text-xl font-bold text-gray-900">{active.submission.name}</h1>
        <p className="mt-1 text-sm text-gray-500">{active.submission.description}</p>

        {!rubric ? (
          <p className="mt-6 text-sm text-gray-500">No rubric configured for this track yet.</p>
        ) : (
          <div className="mt-6 space-y-4">
            {rubric.criteria.map((c) => (
              <div key={c.id}>
                <label className="block text-sm font-medium text-gray-700">
                  {c.name} <span className="text-gray-400">({(Number(c.weight) * 100).toFixed(0)}%)</span>
                </label>
                <input
                  type="range"
                  min={rubric.scaleMin}
                  max={rubric.scaleMax}
                  data-testid={`score-slider-${c.name}`}
                  value={values[c.id] ?? rubric.scaleMin}
                  onChange={(e) => setValues({ ...values, [c.id]: Number(e.target.value) })}
                  className="mt-1 w-full"
                />
                <div className="text-sm text-gray-600">{values[c.id] ?? rubric.scaleMin}</div>
              </div>
            ))}
            <div>
              <label className="block text-sm font-medium text-gray-700">Overall feedback</label>
              <textarea
                rows={3}
                data-testid="score-feedback"
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>

            {error && <p data-testid="score-error" className="text-sm text-red-600">{error}</p>}
            {message && <p data-testid="score-message" className="text-sm text-green-700">{message}</p>}

            <div className="flex gap-3">
              <button
                disabled={busy}
                onClick={() => submitScore(rubric, false)}
                data-testid="score-save-draft"
                className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50"
              >
                Save draft
              </button>
              <button
                disabled={busy}
                onClick={() => submitScore(rubric, true)}
                data-testid="score-submit-final"
                className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-dark disabled:opacity-50"
              >
                Submit score
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-xl font-bold text-gray-900">Your judging queue</h1>
      {queue.length === 0 ? (
        <p className="mt-4 text-sm text-gray-500">No submissions assigned to you yet.</p>
      ) : (
        <div className="mt-4 space-y-2">
          {queue.map((entry) => (
            <button
              key={entry.assignment.id}
              onClick={() => openEntry(entry)}
              data-testid="queue-item"
              className="flex w-full items-center justify-between rounded-lg border border-gray-200 bg-white p-4 text-left hover:border-accent"
            >
              <div>
                <div className="font-medium text-gray-900">{entry.submission.name}</div>
                <div className="text-sm text-gray-500">{entry.submission.tagline}</div>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-xs ${
                  entry.assignment.status === "completed"
                    ? "bg-green-100 text-green-700"
                    : entry.assignment.status === "in_progress"
                      ? "bg-yellow-100 text-yellow-700"
                      : "bg-gray-100 text-gray-600"
                }`}
              >
                {entry.assignment.status.replace("_", " ")}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
