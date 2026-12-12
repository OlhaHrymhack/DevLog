import type { StatusUpdateRequestedTone } from "@/entities/agentRun";

/** Контракт між Next.js, workflow і activity. Лише типи: файл імпортується в бандл workflow. */
export type StatusUpdateJob = { taskId: string; tone: StatusUpdateRequestedTone; serious: boolean };

export type StatusUpdateJobResult = { runId: string; status: "result" | "fallback" };

export type ScheduleState = {
  status: "scheduled" | "running" | "cancelled" | "completed";
  /** Абсолютний дедлайн, мс від epoch. */
  fireAt: number;
  result: StatusUpdateJobResult | null;
};

export type ScheduledStatusUpdateParams = { job: StatusUpdateJob; fireAt: number };

export type StatusUpdateActivities = {
  generateStatusUpdate: (job: StatusUpdateJob) => Promise<StatusUpdateJobResult>;
};
