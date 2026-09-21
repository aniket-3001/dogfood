"use client";

import type { Event, MyEventInvite, Prize, Submission } from "@hackpulse/shared";
import Link from "next/link";
import { useEffect, useState } from "react";

import { api } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import {
  computePlacements,
  computeWonPrizes,
  type Placement,
  type ResultsResponse,
} from "../lib/results";

interface QueueEntry {
  assignment: { id: string; status: string };
}

interface PendingItem {
  kind: "judging";
  eventId: string;
  eventName: string;
  count: number;
}
// Requested explicitly: every participant should hear their rank, whether
// or not they won anything, not just the one team that happened to place
// first. Separate from WinItem below by design -- a placement is always
// true once results publish, a prize win is a distinct, rarer fact about
// the same result.
interface RankItem {
  kind: "rank";
  eventId: string;
  eventName: string;
  placements: Placement[];
}
// Requested explicitly: winning an actual configured prize (rank <= that
// prize's winnerCount, within its track or overall) is worth a separate,
// more specific notification than the general rank one above.
interface WinItem {
  kind: "win";
  eventId: string;
  eventName: string;
  prizeNames: string[];
}
interface InviteItem {
  kind: "invite";
  inviteId: string;
  eventId: string;
  eventName: string;
  role: "judge" | "organizer";
  trackNames: string[];
  invitedByName: string;
}
type NotificationItem = PendingItem | RankItem | WinItem | InviteItem;

// Consolidates "pending judging" and "you won" into one place reachable
// from every page, instead of each living as a page-specific banner a
// user only sees by being on the right page.
export function NotificationsBell() {
  const { user, refresh } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [open, setOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  // Re-fetches on an interval and whenever the dropdown opens, rather than
  // just once on mount, so the count doesn't go stale after an action
  // elsewhere (scoring, results publishing) changes it.
  useEffect(() => {
    if (!user) {
      return;
    }
    const id = setInterval(() => setRefreshKey((k) => k + 1), 30_000);
    return () => clearInterval(id);
  }, [user]);

  useEffect(() => {
    if (open) {
      setRefreshKey((k) => k + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!user) {
      setItems([]);
      return;
    }
    let cancelled = false;

    async function load() {
      const judgeEventIds = user!.eventRoles
        .filter((r) => r.role === "judge")
        .map((r) => r.eventId);
      const pendingPromise = Promise.all(
        judgeEventIds.map(async (eventId) => {
          const [event, queue] = await Promise.all([
            api.get<Event>(`/events/${eventId}`).catch(() => null),
            api.get<QueueEntry[]>(`/events/${eventId}/judging/queue`).catch(() => []),
          ]);
          const count = queue.filter((q) => q.assignment.status !== "completed").length;
          return event && count > 0
            ? ({ kind: "judging", eventId, eventName: event.name, count } as PendingItem)
            : null;
        }),
      );

      const minePromise = api
        .get<{ items: Event[] }>("/events?phase=mine&limit=100")
        .then((r) => r.items.filter((e) => e.status === "results_published"))
        .catch(() => [] as Event[]);

      const invitesPromise = api.get<MyEventInvite[]>("/users/me/event-invites").catch(() => []);

      const [pendingResults, publishedMine, invites] = await Promise.all([
        pendingPromise,
        minePromise,
        invitesPromise,
      ]);

      // Requested explicitly, on both counts: (1) every participant should
      // hear their rank once results publish, not just whoever came first
      // -- previously only rank === 1 produced anything at all; (2) a
      // prize win is a separate fact from a placement, driven by each
      // prize's own winnerCount (top N within its track, or overall if
      // trackId is null), not hardcoded to "rank 1 wins."
      const placementResults = await Promise.all(
        publishedMine.map(async (event) => {
          const [mine, results, prizes] = await Promise.all([
            api.get<Submission[]>(`/events/${event.id}/submissions/mine`).catch(() => []),
            api.get<ResultsResponse>(`/events/${event.id}/results`).catch(() => null),
            api.get<Prize[]>(`/events/${event.id}/prizes`).catch(() => [] as Prize[]),
          ]);
          if (mine.length === 0 || !results) {
            return { rankItem: null, winItem: null };
          }
          const mineIds = new Set(mine.map((s) => s.id));
          const placements = computePlacements(mineIds, results);
          const wonPrizeNames = computeWonPrizes(placements, prizes).map((prize) => prize.name);

          return {
            rankItem:
              placements.length > 0
                ? ({
                    kind: "rank",
                    eventId: event.id,
                    eventName: event.name,
                    placements,
                  } as RankItem)
                : null,
            winItem:
              wonPrizeNames.length > 0
                ? ({
                    kind: "win",
                    eventId: event.id,
                    eventName: event.name,
                    prizeNames: wonPrizeNames,
                  } as WinItem)
                : null,
          };
        }),
      );

      if (!cancelled) {
        setItems([
          ...invites.map((inv): InviteItem => ({
            kind: "invite",
            inviteId: inv.id,
            eventId: inv.eventId,
            eventName: inv.eventName,
            role: inv.role,
            trackNames: inv.trackNames,
            invitedByName: inv.invitedByName,
          })),
          ...pendingResults.filter((r): r is PendingItem => r !== null),
          ...placementResults.map((r) => r.winItem).filter((r): r is WinItem => r !== null),
          ...placementResults.map((r) => r.rankItem).filter((r): r is RankItem => r !== null),
        ]);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
    // refreshKey is a re-fetch trigger, not part of the query itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, refreshKey]);

  // Removes the invite from state immediately rather than waiting for the
  // next poll; a failed request just gets re-added on the next refresh.
  async function respondToInvite(
    inviteId: string,
    eventId: string,
    role: "judge" | "organizer",
    action: "accept" | "decline",
  ) {
    setItems((prev) => prev.filter((i) => !(i.kind === "invite" && i.inviteId === inviteId)));
    const segment = role === "judge" ? "judge-invites" : "organizer-invites";
    try {
      await api.post(`/events/${eventId}/${segment}/${inviteId}/${action}`);
      // Found live: accepting a judge/organizer invite granted the role
      // server-side immediately, but the client's cached eventRoles (from
      // useAuth()) didn't update until some unrelated later refresh — so
      // e.g. the team-registration page's "you organize or judge this
      // event" check kept passing (using the stale, role-less snapshot)
      // right after acceptance, until a full reload. Only needed for
      // "accept" (a decline changes nothing about this user's roles).
      if (action === "accept") {
        await refresh();
      }
    } catch {
      setRefreshKey((k) => k + 1);
    }
  }

  if (!user) {
    return null;
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        data-testid="notifications-bell"
        aria-label="Notifications"
        className="relative rounded-md p-1.5 text-muted hover:bg-surface-alt hover:text-ink"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"
          />
          <path strokeLinecap="round" d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {items.length > 0 && (
          <span
            data-testid="notifications-count"
            className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-pulse font-mono text-[10px] font-semibold text-white"
          >
            {items.length}
          </span>
        )}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            data-testid="notifications-dropdown"
            className="absolute right-0 z-50 mt-2 w-80 rounded-lg border border-line bg-surface p-2 shadow-lg motion-safe:animate-[dropdown-in_150ms_ease-out]"
          >
            {items.length === 0 ? (
              <p className="p-3 text-xs leading-normal text-muted">Nothing new.</p>
            ) : (
              items.map((item) => {
                if (item.kind === "invite") {
                  return (
                    <div
                      key={`invite-${item.inviteId}`}
                      className="rounded-md p-2.5 text-sm leading-relaxed"
                    >
                      <p>
                        <strong>{item.invitedByName}</strong>{" "}
                        {item.role === "judge"
                          ? "invited you to judge"
                          : "invited you to co-organize"}{" "}
                        <strong>{item.eventName}</strong>
                        {item.trackNames.length > 0 && <> ({item.trackNames.join(", ")})</>}
                      </p>
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          data-testid={`invite-accept-${item.inviteId}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            respondToInvite(item.inviteId, item.eventId, item.role, "accept");
                          }}
                          className="rounded-md bg-accent px-3 py-1 text-xs font-medium text-white hover:bg-accent-dark"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          data-testid={`invite-decline-${item.inviteId}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            respondToInvite(item.inviteId, item.eventId, item.role, "decline");
                          }}
                          className="rounded-md border border-line bg-paper px-3 py-1 text-xs font-medium hover:bg-surface-alt"
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  );
                }
                if (item.kind === "judging") {
                  return (
                    <Link
                      key={`judging-${item.eventId}`}
                      href={`/events/${item.eventId}/judge`}
                      onClick={() => setOpen(false)}
                      className="block rounded-md p-2.5 text-sm leading-relaxed hover:bg-surface-alt"
                    >
                      <strong>{item.count}</strong> submission{item.count === 1 ? "" : "s"} waiting
                      for your review in <strong>{item.eventName}</strong>
                    </Link>
                  );
                }
                if (item.kind === "win") {
                  return (
                    <Link
                      key={`win-${item.eventId}`}
                      href={`/events/${item.eventId}`}
                      onClick={() => setOpen(false)}
                      className="block rounded-md p-2.5 text-sm leading-relaxed hover:bg-surface-alt"
                    >
                      You won <strong>{item.prizeNames.join(", ")}</strong> at{" "}
                      <strong>{item.eventName}</strong>
                    </Link>
                  );
                }
                // "rank" -- shown to every participant with a published
                // result, whatever the placement, not just prize winners.
                return (
                  <Link
                    key={`rank-${item.eventId}`}
                    href={`/events/${item.eventId}/results`}
                    onClick={() => setOpen(false)}
                    className="block rounded-md p-2.5 text-sm leading-relaxed hover:bg-surface-alt"
                  >
                    Results are in for <strong>{item.eventName}</strong>:{" "}
                    {item.placements
                      .map((p) => `#${p.rank} of ${p.total} in ${p.label}`)
                      .join(", ")}
                  </Link>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );
}
