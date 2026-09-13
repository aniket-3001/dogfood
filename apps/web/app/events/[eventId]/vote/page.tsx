"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import type { Submission } from "@hackpulse/shared";
import { api, ApiError } from "../../../../lib/api";
import { useAuth } from "../../../../lib/auth-context";

function getVoterToken(): string {
  const key = "hackpulse_voter_token";
  let token = window.localStorage.getItem(key);
  if (!token) {
    token = crypto.randomUUID();
    window.localStorage.setItem(key, token);
  }
  return token;
}

export default function VotePage() {
  const { eventId } = useParams<{ eventId: string }>();
  const { user } = useAuth();
  const [ballot, setBallot] = useState<Submission[] | null>(null);
  const [votesInput, setVotesInput] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function headers(): Record<string, string> {
    return user ? {} : { "X-Voter-Token": getVoterToken() };
  }

  useEffect(() => {
    fetch(`/api/v1/events/${eventId}/ballot`, { headers: headers() })
      .then((r) => r.json())
      .then(setBallot)
      .catch(() => setError("Failed to load ballot"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, user]);

  async function castVote(submissionId: string) {
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/events/${eventId}/votes`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers() },
        body: JSON.stringify({ submissionId, votes: votesInput[submissionId] ?? 1 }),
      });
      const body = await res.json();
      if (!res.ok) throw new ApiError(res.status, body?.error?.code, body?.error?.message ?? "Vote failed");
      setMessage(`Vote recorded (cost: ${body.costPaid ?? 1}).`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to vote");
    }
  }

  if (error && !ballot) return <p className="text-sm text-red-600">{error}</p>;
  if (!ballot) return <p className="text-sm text-gray-500">Loading…</p>;

  return (
    <div>
      <h1 className="text-xl font-bold text-gray-900">Cast your vote</h1>
      <p className="mt-1 text-sm text-gray-500">
        Ballot order is randomized per voter to avoid position bias.
      </p>
      {error && <p data-testid="vote-error" className="mt-2 text-sm text-red-600">{error}</p>}
      {message && <p data-testid="vote-message" className="mt-2 text-sm text-green-700">{message}</p>}

      <div className="mt-6 space-y-3">
        {ballot.map((s) => (
          <div
            key={s.id}
            data-testid="ballot-item"
            className="flex items-center justify-between rounded-lg border border-gray-200 bg-white p-4"
          >
            <div>
              <div className="font-medium text-gray-900">{s.name}</div>
              <div className="text-sm text-gray-500">{s.tagline}</div>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                defaultValue={1}
                data-testid="vote-count-input"
                onChange={(e) => setVotesInput({ ...votesInput, [s.id]: Number(e.target.value) })}
                className="w-16 rounded-md border border-gray-300 px-2 py-1 text-sm"
              />
              <button
                onClick={() => castVote(s.id)}
                data-testid="vote-cast-button"
                className="rounded-md bg-accent px-3 py-1.5 text-sm text-white hover:bg-accent-dark"
              >
                Vote
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
