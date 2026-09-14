import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, eq, ilike, inArray } from "drizzle-orm";
import type { InviteJudgeInput } from "@hackpulse/shared";
import { DB } from "../db/tokens";
import type { Database } from "../db/client";
import { events, eventRoles, judgeAssignments, judgeTrackScopes, tracks, user } from "../db/schema";

@Injectable()
export class JudgesService {
  constructor(@Inject(DB) private readonly db: Database) {}

  // FR-JASSIGN-01 — there is no email provider (NFR-OPS-01: no external
  // service dependency), so "invite" grants the judge role to an existing
  // account rather than sending mail. The organizer shares the event with
  // the judge out of band; the judge must have registered first.
  async invite(eventId: string, input: InviteJudgeInput) {
    const [event] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!event) {
      throw new NotFoundException();
    }

    // Better Auth lowercases email at sign-up, but an organizer typing or
    // pasting a judge's email (from a signature, a spreadsheet) can easily
    // preserve different casing — found live via a test invite using
    // "Judge@..." against a stored "judge@...". Match case-insensitively.
    const [invitee] = await this.db.select().from(user).where(ilike(user.email, input.email));
    if (!invitee) {
      throw new NotFoundException({
        error: {
          code: "NOT_FOUND",
          message: "No account with that email yet — they need to register before being invited",
        },
      });
    }

    const validTracks = await this.db
      .select({ id: tracks.id })
      .from(tracks)
      .where(and(eq(tracks.eventId, eventId), inArray(tracks.id, input.trackIds)));
    if (validTracks.length !== input.trackIds.length) {
      throw new BadRequestException({
        error: { code: "VALIDATION_ERROR", message: "One or more trackIds don't belong to this event" },
      });
    }

    return this.db.transaction(async (tx) => {
      let [role] = await tx
        .select()
        .from(eventRoles)
        .where(
          and(
            eq(eventRoles.eventId, eventId),
            eq(eventRoles.userId, invitee.id),
            eq(eventRoles.role, "judge"),
          ),
        );

      if (!role) {
        [role] = await tx
          .insert(eventRoles)
          .values({ eventId, userId: invitee.id, role: "judge" })
          .returning();
      }

      for (const trackId of input.trackIds) {
        const [existing] = await tx
          .select()
          .from(judgeTrackScopes)
          .where(
            and(eq(judgeTrackScopes.eventRoleId, role.id), eq(judgeTrackScopes.trackId, trackId)),
          );
        if (!existing) {
          await tx.insert(judgeTrackScopes).values({ eventRoleId: role.id, trackId });
        }
      }

      return { userId: invitee.id, eventRoleId: role.id, trackIds: input.trackIds };
    });
  }

  async listForEvent(eventId: string) {
    const roles = await this.db
      .select({ eventRoleId: eventRoles.id, userId: user.id, name: user.name, email: user.email })
      .from(eventRoles)
      .innerJoin(user, eq(user.id, eventRoles.userId))
      .where(and(eq(eventRoles.eventId, eventId), eq(eventRoles.role, "judge")));

    return Promise.all(
      roles.map(async (r) => {
        const scopedTracks = await this.db
          .select({ id: tracks.id, name: tracks.name })
          .from(judgeTrackScopes)
          .innerJoin(tracks, eq(tracks.id, judgeTrackScopes.trackId))
          .where(eq(judgeTrackScopes.eventRoleId, r.eventRoleId));
        return { ...r, tracks: scopedTracks };
      }),
    );
  }

  // Deletes the eventRole (cascades judgeTrackScopes) and this judge's
  // assignments for the event — judgeAssignments.judgeUserId points at
  // user.id, not eventRoles, so it wouldn't otherwise be cleaned up.
  // Cascades scores/criterionScores/scoreRevisions for those assignments;
  // the frontend confirms with the organizer before calling this.
  async remove(eventId: string, eventRoleId: string) {
    const [role] = await this.db
      .select()
      .from(eventRoles)
      .where(
        and(
          eq(eventRoles.id, eventRoleId),
          eq(eventRoles.eventId, eventId),
          eq(eventRoles.role, "judge"),
        ),
      );
    if (!role) {
      throw new NotFoundException();
    }

    await this.db.transaction(async (tx) => {
      await tx
        .delete(judgeAssignments)
        .where(and(eq(judgeAssignments.eventId, eventId), eq(judgeAssignments.judgeUserId, role.userId)));
      await tx.delete(eventRoles).where(eq(eventRoles.id, eventRoleId));
    });
  }
}
