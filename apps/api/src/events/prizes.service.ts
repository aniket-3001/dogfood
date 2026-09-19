import type { CreatePrizeInput } from "@hackpulse/shared";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, eq } from "drizzle-orm";

import type { Database } from "../db/client";
import { events, prizes } from "../db/schema";
import { DB } from "../db/tokens";

@Injectable()
export class PrizesService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async create(eventId: string, input: CreatePrizeInput) {
    const [event] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!event) {
      throw new NotFoundException();
    }

    const [prize] = await this.db
      .insert(prizes)
      .values({ eventId, trackId: input.trackId, name: input.name, description: input.description })
      .returning();

    return prize;
  }

  // Public — prizes are part of what draws participants to an event
  // before they have any role in it, same reasoning as the public gallery.
  async listForEvent(eventId: string) {
    return this.db.select().from(prizes).where(eq(prizes.eventId, eventId));
  }

  async delete(eventId: string, prizeId: string) {
    const [prize] = await this.db
      .select()
      .from(prizes)
      .where(and(eq(prizes.id, prizeId), eq(prizes.eventId, eventId)));
    if (!prize) {
      throw new NotFoundException();
    }

    await this.db.delete(prizes).where(eq(prizes.id, prizeId));
  }
}
