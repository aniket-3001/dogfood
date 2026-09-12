import { z } from "zod";

export const EventStatus = z.enum([
  "draft",
  "registration_open",
  "submissions_open",
  "judging",
  "results_published",
  "archived",
]);
export type EventStatus = z.infer<typeof EventStatus>;

export const GalleryVisibility = z.enum(["open", "participants_only", "hidden"]);
export const VotingMode = z.enum(["disabled", "single_vote", "quadratic"]);
export const VotingAccess = z.enum(["open_link", "email_gated", "authenticated"]);
export const ScoringMode = z.enum(["rubric", "pairwise"]);

export const Event = z.object({
  id: z.string().uuid(),
  slug: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(""),
  timezone: z.string(),
  registrationOpenAt: z.string().datetime(),
  registrationCloseAt: z.string().datetime(),
  submissionOpenAt: z.string().datetime(),
  submissionCloseAt: z.string().datetime(),
  judgingOpenAt: z.string().datetime(),
  judgingCloseAt: z.string().datetime(),
  resultsPublishAt: z.string().datetime().nullable(),
  status: EventStatus,
  galleryVisibility: GalleryVisibility,
  votingMode: VotingMode,
  scoringMode: ScoringMode,
});
export type Event = z.infer<typeof Event>;

export const CreateEventInput = Event.omit({ id: true, status: true }).extend({
  status: EventStatus.default("draft"),
});
export type CreateEventInput = z.infer<typeof CreateEventInput>;

export const Track = z.object({
  id: z.string().uuid(),
  eventId: z.string().uuid(),
  name: z.string().min(1),
  description: z.string().default(""),
});
export type Track = z.infer<typeof Track>;
