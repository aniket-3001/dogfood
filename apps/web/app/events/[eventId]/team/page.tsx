"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import type { Team, TeamMember } from "@hackpulse/shared";
import { api, ApiError } from "../../../../lib/api";

type TeamWithMembers = Team & { members: TeamMember[] };

export default function TeamPage() {
  const { eventId } = useParams<{ eventId: string }>();
  const [team, setTeam] = useState<TeamWithMembers | null | undefined>(undefined);
  const [name, setName] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    api
      .get<TeamWithMembers | null>(`/events/${eventId}/teams/mine`)
      .then(setTeam)
      .catch((e) => setError(e instanceof ApiError ? e.message : "Failed to load"));
  };

  useEffect(load, [eventId]);

  async function createTeam(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post(`/events/${eventId}/teams`, { name });
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create team");
    } finally {
      setBusy(false);
    }
  }

  async function joinTeam(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post("/teams/join", { inviteCode });
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to join team");
    } finally {
      setBusy(false);
    }
  }

  if (team === undefined) return <p className="text-sm text-gray-500">Loading…</p>;

  if (team) {
    return (
      <div className="max-w-lg">
        <h1 className="text-xl font-bold text-gray-900">{team.name}</h1>
        <p className="mt-1 text-sm text-gray-500">
          Invite code:{" "}
          <span data-testid="team-invite-code" className="font-mono font-medium text-gray-800">
            {team.inviteCode}
          </span>
        </p>
        <h2 className="mt-6 text-sm font-semibold text-gray-700">Members</h2>
        <ul data-testid="team-members" className="mt-2 space-y-1 text-sm text-gray-600">
          {team.members.map((m) => (
            <li key={m.id}>
              {m.userName}
              {m.userId === team.ownerUserId ? " (owner)" : ""}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="grid max-w-2xl gap-8 sm:grid-cols-2">
      <form onSubmit={createTeam} className="space-y-3">
        <h2 className="font-semibold text-gray-900">Create a team</h2>
        <input
          required
          placeholder="Team name"
          data-testid="team-create-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={busy}
          data-testid="team-create-submit"
          className="w-full rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-dark disabled:opacity-50"
        >
          Create
        </button>
      </form>
      <form onSubmit={joinTeam} className="space-y-3">
        <h2 className="font-semibold text-gray-900">Join with an invite code</h2>
        <input
          required
          placeholder="Invite code"
          data-testid="team-join-code"
          value={inviteCode}
          onChange={(e) => setInviteCode(e.target.value)}
          className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={busy}
          data-testid="team-join-submit"
          className="w-full rounded-md border border-gray-300 px-4 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50"
        >
          Join
        </button>
      </form>
      {error && <p data-testid="team-error" className="text-sm text-red-600 sm:col-span-2">{error}</p>}
    </div>
  );
}
