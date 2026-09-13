import { z } from "zod";

// FR-JASSIGN-01
export const InviteJudgeInput = z.object({
  email: z.string().email(),
  trackIds: z.array(z.string().uuid()).min(1),
});
export type InviteJudgeInput = z.infer<typeof InviteJudgeInput>;

// FR-SCORE-01 — weights are fractions of 1.0 and must sum to it.
export const RubricCriterionInput = z.object({
  name: z.string().min(1),
  description: z.string().default(""),
  weight: z.number().positive().max(1),
});
export type RubricCriterionInput = z.infer<typeof RubricCriterionInput>;

export const CreateRubricInput = z.object({
  name: z.string().min(1),
  trackId: z.string().uuid().nullable().default(null),
  scaleMin: z.number().int().default(1),
  scaleMax: z.number().int().default(5),
  criteria: z.array(RubricCriterionInput).min(1),
});
export type CreateRubricInput = z.infer<typeof CreateRubricInput>;

// Output shapes, as returned by the API — distinct from the *Input schemas
// above, which describe what the client sends to create one.
export const RubricCriterion = z.object({
  id: z.string().uuid(),
  rubricId: z.string().uuid(),
  name: z.string(),
  description: z.string(),
  weight: z.string(), // numeric(5,4) comes back as a string — see DATA-MODEL.md
  sortOrder: z.number().int(),
});
export type RubricCriterion = z.infer<typeof RubricCriterion>;

export const Rubric = z.object({
  id: z.string().uuid(),
  eventId: z.string().uuid(),
  trackId: z.string().uuid().nullable(),
  name: z.string(),
  scaleMin: z.number().int(),
  scaleMax: z.number().int(),
  criteria: z.array(RubricCriterion),
});
export type Rubric = z.infer<typeof Rubric>;

// FR-JASSIGN-02
export const CreateAssignmentsInput = z.discriminatedUnion("strategy", [
  z.object({
    strategy: z.literal("manual"),
    submissionIds: z.array(z.string().uuid()).min(1),
    judgeUserIds: z.array(z.string()).min(1),
  }),
  z.object({
    strategy: z.literal("algorithmic"),
    trackId: z.string().uuid(),
    minJudgesPerSubmission: z.number().int().min(1).default(2),
  }),
]);
export type CreateAssignmentsInput = z.infer<typeof CreateAssignmentsInput>;

// FR-SCORE-02
export const CriterionScoreInput = z.object({
  rubricCriterionId: z.string().uuid(),
  value: z.number(),
  feedback: z.string().nullable().optional(),
});
export type CriterionScoreInput = z.infer<typeof CriterionScoreInput>;

export const SaveScoreInput = z.object({
  overallFeedback: z.string().nullable().optional(),
  criterionScores: z.array(CriterionScoreInput).min(1),
});
export type SaveScoreInput = z.infer<typeof SaveScoreInput>;

export const NormalizationMethod = z.enum(["z_score", "min_max"]);
export type NormalizationMethod = z.infer<typeof NormalizationMethod>;

// FR-PAIR
export const PairwiseCompareInput = z.object({
  trackId: z.string().uuid(),
  submissionA: z.string().uuid(),
  submissionB: z.string().uuid(),
  winner: z.enum(["a", "b", "tie"]),
});
export type PairwiseCompareInput = z.infer<typeof PairwiseCompareInput>;
