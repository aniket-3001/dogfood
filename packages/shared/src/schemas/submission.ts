import { z } from "zod";

export const SubmissionStatus = z.enum(["draft", "submitted"]);
export type SubmissionStatus = z.infer<typeof SubmissionStatus>;

// FR-SUB — the stable submission field set (HACKATHON-BRIEF.md's reference
// list: name, tagline, long description, thumbnail, gallery, demo video,
// repo, live link, tech tags, track, plus custom questions).
export const Submission = z.object({
  id: z.string().uuid(),
  teamId: z.string().uuid(),
  trackId: z.string().uuid(),
  name: z.string().min(1),
  tagline: z.string().default(""),
  description: z.string().default(""),
  thumbnailUrl: z.string().url().nullable(),
  galleryImageUrls: z.array(z.string().url()).default([]),
  demoVideoUrl: z.string().url().nullable(),
  repoUrl: z.string().url().nullable(),
  liveUrl: z.string().url().nullable(),
  techTags: z.array(z.string()).default([]),
  status: SubmissionStatus,
  submittedAt: z.string().datetime().nullable(),
});
export type Submission = z.infer<typeof Submission>;

export const CreateSubmissionInput = Submission.omit({
  id: true,
  teamId: true,
  status: true,
  submittedAt: true,
}).partial({
  tagline: true,
  description: true,
  thumbnailUrl: true,
  galleryImageUrls: true,
  demoVideoUrl: true,
  repoUrl: true,
  liveUrl: true,
  techTags: true,
});
export type CreateSubmissionInput = z.infer<typeof CreateSubmissionInput>;

// FR-SUB-02: draft edits — everything but the track is mutable up to the
// deadline; the track is fixed at creation since it determines the rubric.
export const UpdateSubmissionInput = CreateSubmissionInput.omit({ trackId: true }).partial();
export type UpdateSubmissionInput = z.infer<typeof UpdateSubmissionInput>;
