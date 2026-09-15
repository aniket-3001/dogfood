import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { PROFILE_FIELDS, type Profile, type PublicProfile, type UpdateProfileInput } from "@hackpulse/shared";
import { DB } from "../db/tokens";
import type { Database } from "../db/client";
import { profiles, user } from "../db/schema";

function emptyProfile(userId: string): Profile {
  return {
    userId,
    bio: "",
    workplace: "",
    skills: [],
    githubUrl: null,
    linkedinUrl: null,
    websiteUrl: null,
    visibleFields: [...PROFILE_FIELDS],
  };
}

@Injectable()
export class ProfilesService {
  constructor(@Inject(DB) private readonly db: Database) {}

  // A user who has never touched their profile has no row at all — return
  // the same shape a fresh one would have rather than 404ing, so the
  // owner's own edit form always has something to render.
  async getMine(userId: string): Promise<Profile> {
    const [row] = await this.db.select().from(profiles).where(eq(profiles.userId, userId));
    if (!row) {
      return emptyProfile(userId);
    }
    return row;
  }

  async update(userId: string, input: UpdateProfileInput): Promise<Profile> {
    const [existing] = await this.db.select().from(profiles).where(eq(profiles.userId, userId));
    if (existing) {
      const [updated] = await this.db
        .update(profiles)
        .set(input)
        .where(eq(profiles.userId, userId))
        .returning();
      return updated;
    }
    const [created] = await this.db
      .insert(profiles)
      .values({ userId, ...input })
      .returning();
    return created;
  }

  // FR-scope note (this feature has no FR-id yet): a non-owner, non-admin
  // caller only ever sees fields the owner put in visibleFields — name is
  // the one exception, always shown, since it's needed just to identify
  // whose profile this is (same posture as a team member's name
  // elsewhere in this app). A user with no profile row yet still resolves
  // (just name, nothing else) rather than 404ing, since "hasn't filled
  // out a profile" isn't the same as "doesn't exist."
  async getPublic(targetUserId: string, isPrivileged: boolean): Promise<PublicProfile> {
    const [u] = await this.db.select({ name: user.name }).from(user).where(eq(user.id, targetUserId));
    if (!u) {
      throw new NotFoundException();
    }

    const [row] = await this.db.select().from(profiles).where(eq(profiles.userId, targetUserId));
    if (!row) {
      return { userId: targetUserId, name: u.name };
    }
    if (isPrivileged) {
      const { userId: _userId, ...rest } = row;
      return { userId: targetUserId, name: u.name, ...rest };
    }

    const visible = new Set(row.visibleFields);
    const result: PublicProfile = { userId: targetUserId, name: u.name };
    if (visible.has("bio")) result.bio = row.bio;
    if (visible.has("workplace")) result.workplace = row.workplace;
    if (visible.has("skills")) result.skills = row.skills;
    if (visible.has("githubUrl")) result.githubUrl = row.githubUrl;
    if (visible.has("linkedinUrl")) result.linkedinUrl = row.linkedinUrl;
    if (visible.has("websiteUrl")) result.websiteUrl = row.websiteUrl;
    return result;
  }
}
