import type { CurrentUser } from "@hackpulse/shared";
import {
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";

import type { Database } from "../../db/client";
import { AssignmentOwnershipGuard } from "./assignment-ownership.guard";

const EVENT_A = "11111111-1111-1111-1111-111111111111";
const ASSIGNMENT_ID = "22222222-2222-2222-2222-222222222222";

function makeDb(assignment: { id: string; eventId: string; judgeUserId: string } | undefined) {
  return {
    select: () => ({
      from: () => ({
        where: () => Promise.resolve(assignment ? [assignment] : []),
      }),
    }),
  } as unknown as Database;
}

function makeContext(user: CurrentUser | null): ExecutionContext {
  const request = { user, params: { assignmentId: ASSIGNMENT_ID } };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function judge(id: string): CurrentUser {
  return {
    id,
    email: `${id}@example.com`,
    name: "Judge",
    locale: "en",
    timezone: "UTC",
    isAdmin: false,
    canOrganizeEvents: false,
    eventRoles: [{ eventId: EVENT_A, role: "judge" }],
  };
}

describe("AssignmentOwnershipGuard", () => {
  it("denies an unauthenticated caller", async () => {
    const guard = new AssignmentOwnershipGuard(
      makeDb({ id: ASSIGNMENT_ID, eventId: EVENT_A, judgeUserId: "judge-a" }),
    );
    await expect(guard.canActivate(makeContext(null))).rejects.toThrow(UnauthorizedException);
  });

  it("404s a nonexistent assignment rather than leaking a filtered result", async () => {
    const guard = new AssignmentOwnershipGuard(makeDb(undefined));
    await expect(guard.canActivate(makeContext(judge("judge-a")))).rejects.toThrow(
      NotFoundException,
    );
  });

  it("denies a different judge's assignment — the core isolation property", async () => {
    const guard = new AssignmentOwnershipGuard(
      makeDb({ id: ASSIGNMENT_ID, eventId: EVENT_A, judgeUserId: "judge-a" }),
    );
    await expect(guard.canActivate(makeContext(judge("judge-b")))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it("allows the assigned judge", async () => {
    const guard = new AssignmentOwnershipGuard(
      makeDb({ id: ASSIGNMENT_ID, eventId: EVENT_A, judgeUserId: "judge-a" }),
    );
    await expect(guard.canActivate(makeContext(judge("judge-a")))).resolves.toBe(true);
  });

  it("allows the event's organizer even though they are not the assigned judge", async () => {
    const guard = new AssignmentOwnershipGuard(
      makeDb({ id: ASSIGNMENT_ID, eventId: EVENT_A, judgeUserId: "judge-a" }),
    );
    const organizer: CurrentUser = {
      ...judge("org-a"),
      eventRoles: [{ eventId: EVENT_A, role: "organizer" }],
    };
    await expect(guard.canActivate(makeContext(organizer))).resolves.toBe(true);
  });

  // Found live: a global admin used to bypass this unconditionally,
  // regardless of whether the assignment even existed or belonged to an
  // event they organize. Deliberately reversed.
  it("does not let a global admin bypass a nonexistent assignment", async () => {
    const guard = new AssignmentOwnershipGuard(makeDb(undefined));
    const admin: CurrentUser = { ...judge("admin-a"), isAdmin: true, eventRoles: [] };
    await expect(guard.canActivate(makeContext(admin))).rejects.toThrow(NotFoundException);
  });

  it("denies a global admin who is neither the assigned judge nor that event's organizer", async () => {
    const guard = new AssignmentOwnershipGuard(
      makeDb({ id: ASSIGNMENT_ID, eventId: EVENT_A, judgeUserId: "judge-a" }),
    );
    const admin: CurrentUser = { ...judge("admin-a"), isAdmin: true, eventRoles: [] };
    await expect(guard.canActivate(makeContext(admin))).rejects.toThrow(ForbiddenException);
  });

  it("still allows a global admin who also organizes this event", async () => {
    const guard = new AssignmentOwnershipGuard(
      makeDb({ id: ASSIGNMENT_ID, eventId: EVENT_A, judgeUserId: "judge-a" }),
    );
    const admin: CurrentUser = {
      ...judge("admin-a"),
      isAdmin: true,
      eventRoles: [{ eventId: EVENT_A, role: "organizer" }],
    };
    await expect(guard.canActivate(makeContext(admin))).resolves.toBe(true);
  });
});
