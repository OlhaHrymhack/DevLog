import { z } from "zod";
import { StatusUpdateRequestedToneSchema, StatusUpdateSchema } from "./statusUpdate";

export const SCHEDULE_DELAY_MINUTES = { min: 1, max: 1440, default: 5 } as const;
export const SCHEDULE_STATUSES = ["none", "scheduled", "running", "completed", "cancelled", "failed"] as const;

const delayMinutes = z.number().int().min(SCHEDULE_DELAY_MINUTES.min).max(SCHEDULE_DELAY_MINUTES.max);

/** Тіло POST: `taskId` приходить із шляху. */
export const ScheduleStatusUpdateInputSchema = z.strictObject({
  tone: StatusUpdateRequestedToneSchema,
  serious: z.boolean().optional(),
  delayMinutes: delayMinutes.default(SCHEDULE_DELAY_MINUTES.default),
}).refine((input) => !(input.tone === "humor" && input.serious), {
  path: ["tone"],
  message: "Тон «з гумором» недоступний у серйозному режимі",
});

/** Тіло PATCH: нова затримка, відлік від зараз. */
export const RescheduleStatusUpdateInputSchema = z.strictObject({ delayMinutes });

export const ScheduledStatusUpdateSchema = z.object({
  status: z.enum(SCHEDULE_STATUSES),
  fireAt: z.iso.datetime().nullable(),
  runId: z.string().nullable(),
  draft: StatusUpdateSchema.nullable(),
  /** Чернетка — шаблонна (агента відхилено). */
  fallback: z.boolean(),
  error: z.string().nullable(),
});

export type ScheduleStatus = z.infer<typeof ScheduledStatusUpdateSchema>["status"];
export type ScheduledStatusUpdate = z.infer<typeof ScheduledStatusUpdateSchema>;
export type ScheduleStatusUpdateInput = z.input<typeof ScheduleStatusUpdateInputSchema>;
