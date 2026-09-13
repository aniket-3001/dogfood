"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { api, ApiError } from "../../../../lib/api";

interface RubricRanking {
  submissionId: string;
  rawMean: string;
  normalizedMean: string;
  rank: number;
}
interface RubricResult {
  rubricId: string;
  rubricName: string;
  trackId: string | null;
  rankings: RubricRanking[];
}
interface PairwiseRanking {
  submissionId: string;
  btStrength: string;
  rank: number;
  ciLow: string;
  ciHigh: string;
}
interface PairwiseResult {
  trackId: string;
  trackName: string;
  rankings: PairwiseRanking[];
}
interface VoteTallyRow {
  submissionId: string;
  totalVotes: number;
  voterCount: number;
}
interface ResultsResponse {
  rubricResults: RubricResult[];
  pairwiseResults: PairwiseResult[];
  voteTally: VoteTallyRow[];
}

export default function ResultsPage() {
  const { eventId } = useParams<{ eventId: string }>();
  const [results, setResults] = useState<ResultsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<ResultsResponse>(`/events/${eventId}/results`)
      .then(setResults)
      .catch((e) =>
        setError(
          e instanceof ApiError && e.status === 403
            ? "Results have not been published yet."
            : "Failed to load results",
        ),
      );
  }, [eventId]);

  if (error) return <p className="text-sm text-gray-600">{error}</p>;
  if (!results) return <p className="text-sm text-gray-500">Loading…</p>;

  return (
    <div className="space-y-10">
      <h1 className="text-2xl font-bold text-gray-900">Results</h1>

      {results.rubricResults.map((r) => (
        <section key={r.rubricId}>
          <h2 className="text-lg font-semibold text-gray-900">{r.rubricName}</h2>
          <table className="mt-3 w-full max-w-lg text-sm">
            <thead>
              <tr className="text-left text-gray-500">
                <th className="pb-1">Rank</th>
                <th className="pb-1">Submission</th>
                <th className="pb-1">Raw</th>
                <th className="pb-1">Normalized</th>
              </tr>
            </thead>
            <tbody>
              {r.rankings.map((row) => (
                <tr key={row.submissionId} className="border-t border-gray-100">
                  <td className="py-1">{row.rank}</td>
                  <td className="py-1 font-mono text-xs">{row.submissionId.slice(0, 8)}</td>
                  <td className="py-1">{Number(row.rawMean).toFixed(2)}</td>
                  <td className="py-1">{Number(row.normalizedMean).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}

      {results.pairwiseResults
        .filter((p) => p.rankings.length > 0)
        .map((p) => (
          <section key={p.trackId}>
            <h2 className="text-lg font-semibold text-gray-900">{p.trackName} (pairwise)</h2>
            <table className="mt-3 w-full max-w-lg text-sm">
              <thead>
                <tr className="text-left text-gray-500">
                  <th className="pb-1">Rank</th>
                  <th className="pb-1">Submission</th>
                  <th className="pb-1">Strength</th>
                  <th className="pb-1">95% CI</th>
                </tr>
              </thead>
              <tbody>
                {p.rankings.map((row) => (
                  <tr key={row.submissionId} className="border-t border-gray-100">
                    <td className="py-1">{row.rank}</td>
                    <td className="py-1 font-mono text-xs">{row.submissionId.slice(0, 8)}</td>
                    <td className="py-1">{Number(row.btStrength).toFixed(3)}</td>
                    <td className="py-1">
                      [{Number(row.ciLow).toFixed(2)}, {Number(row.ciHigh).toFixed(2)}]
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}

      <section>
        <h2 className="text-lg font-semibold text-gray-900">Community votes</h2>
        {results.voteTally.length === 0 ? (
          <p className="mt-2 text-sm text-gray-500">No votes cast.</p>
        ) : (
          <table className="mt-3 w-full max-w-lg text-sm">
            <thead>
              <tr className="text-left text-gray-500">
                <th className="pb-1">Submission</th>
                <th className="pb-1">Total votes</th>
                <th className="pb-1">Voters</th>
              </tr>
            </thead>
            <tbody>
              {results.voteTally.map((row) => (
                <tr key={row.submissionId} className="border-t border-gray-100">
                  <td className="py-1 font-mono text-xs">{row.submissionId.slice(0, 8)}</td>
                  <td className="py-1">{row.totalVotes}</td>
                  <td className="py-1">{row.voterCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
