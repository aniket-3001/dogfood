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
  bannerImageUrl: z.string().url().nullable().default(null),
  timezone: z.string(),
  registrationOpenAt: z.string().datetime(),
  registrationCloseAt: z.string().datetime(),
  submissionOpenAt: z.string().datetime(),
  submissionCloseAt: z.string().datetime(),
  judgingOpenAt: z.string().datetime(),
  judgingCloseAt: z.string().datetime(),
  resultsPublishAt: z.string().datetime().nullable(),
  status: EventStatus,
  // Computed fresh on every read from `status` + the window timestamps
  // above, never stored or client-supplied — see EventsService's
  // computeDisplayStatus. `status` itself stays exactly what the organizer
  // set (draft / results_published / archived are genuine manual actions);
  // this is what the UI should actually render as the event's current
  // phase, since the three in-between status values (registration_open /
  // submissions_open / judging) drift stale the moment nobody remembers to
  // update them by hand.
  displayStatus: EventStatus,
  galleryVisibility: GalleryVisibility,
  votingMode: VotingMode,
  votingAccess: VotingAccess,
  scoringMode: ScoringMode,
  maxTeamSize: z.number().int().min(1).max(4),
});
export type Event = z.infer<typeof Event>;

export const CreateEventInput = Event.omit({ id: true, status: true, displayStatus: true })
  .extend({
    status: EventStatus.default("draft"),
    galleryVisibility: GalleryVisibility.default("hidden"),
    votingMode: VotingMode.default("disabled"),
    votingAccess: VotingAccess.default("authenticated"),
    scoringMode: ScoringMode.default("rubric"),
    resultsPublishAt: z.string().datetime().nullable().default(null),
    maxTeamSize: z.number().int().min(1).max(4).default(4),
  })
  .partial({
    galleryVisibility: true,
    votingMode: true,
    votingAccess: true,
    scoringMode: true,
    resultsPublishAt: true,
    maxTeamSize: true,
    bannerImageUrl: true,
  });
export type CreateEventInput = z.infer<typeof CreateEventInput>;

// FR-EVT-03: structural-change constraints — a caller may never move a
// deadline that has already passed, and may never change status backwards
// once judging has started. Enforced in EventsService, not just narrowed
// here, but narrowing the shape here keeps the API from even accepting an
// id/slug rewrite through the update path.
export const UpdateEventInput = CreateEventInput.omit({ slug: true }).partial();
export type UpdateEventInput = z.infer<typeof UpdateEventInput>;

export const Track = z.object({
  id: z.string().uuid(),
  eventId: z.string().uuid(),
  name: z.string().min(1),
  description: z.string().default(""),
});
export type Track = z.infer<typeof Track>;

export const CreateTrackInput = Track.omit({ id: true, eventId: true });
export type CreateTrackInput = z.infer<typeof CreateTrackInput>;

// FR-EVT-01 — configurable per event, optionally scoped to one track
// (event-wide when trackId is null).
export const CreatePrizeInput = z.object({
  trackId: z.string().uuid().nullable().default(null),
  name: z.string().min(1),
  description: z.string().default(""),
});
export type CreatePrizeInput = z.infer<typeof CreatePrizeInput>;

export const Prize = z.object({
  id: z.string().uuid(),
  eventId: z.string().uuid(),
  trackId: z.string().uuid().nullable(),
  name: z.string(),
  description: z.string(),
});
export type Prize = z.infer<typeof Prize>;

// FR-SUB-01 — organizer-defined custom questions, scoped event-wide
// (trackId null) or to one track.
export const CustomQuestionType = z.enum([
  "text",
  "long_text",
  "url",
  "number",
  "single_select",
  "multi_select",
]);
export type CustomQuestionType = z.infer<typeof CustomQuestionType>;

export const CreateCustomQuestionInput = z
  .object({
    trackId: z.string().uuid().nullable().default(null),
    label: z.string().min(1),
    type: CustomQuestionType,
    options: z.array(z.string().min(1)).nullable().default(null),
    required: z.boolean().default(false),
  })
  .refine(
    (v) =>
      v.type === "single_select" || v.type === "multi_select"
        ? !!v.options && v.options.length > 0
        : true,
    { message: "options is required for single_select/multi_select questions", path: ["options"] },
  );
export type CreateCustomQuestionInput = z.infer<typeof CreateCustomQuestionInput>;

export const CustomQuestion = z.object({
  id: z.string().uuid(),
  eventId: z.string().uuid(),
  trackId: z.string().uuid().nullable(),
  label: z.string(),
  type: CustomQuestionType,
  options: z.array(z.string()).nullable(),
  required: z.boolean(),
  sortOrder: z.number().int(),
});
export type CustomQuestion = z.infer<typeof CustomQuestion>;
