import type { CurrentUser } from "@hackpulse/shared";

// Found live: this exact check — "does this user hold the organizer role on
// this specific event" — was independently reimplemented 7 times across
// comments/gallery/voting/certificates/results/teams/events services, three
// of them as near-identical private isOrganizerOrAdmin() helpers, most of
// them also OR-ing in currentUser.isAdmin as an automatic bypass. That bypass
// is deliberately gone: an admin is no longer granted organizer access to an
// event just by being an admin — only an actual per-event "organizer"
// eventRoles row does that (RolesGuard and AssignmentOwnershipGuard drop the
// same isAdmin bypass separately, since they're guards, not callers of this).
// One shared helper means the "admin no longer bypasses this" fix only had to
// be made correctly once, not independently at every call site.
export function isEventOrganizer(user: CurrentUser | null, eventId: string): boolean {
  if (!user) {
    return false;
  }
  return user.eventRoles.some((r) => r.eventId === eventId && r.role === "organizer");
}
