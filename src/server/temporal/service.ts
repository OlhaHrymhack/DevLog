import "server-only";
import {
  RescheduleStatusUpdateInputSchema, ScheduleStatusUpdateInputSchema, StatusUpdateSchema, type ScheduledStatusUpdate,
} from "@/entities/agentRun";
import { NotFoundError } from "@/shared/api/errors";
import { createAgentRunRepository } from "../agentRuns/repository";
import { getDb, type DbExecutor } from "../db/client";
import { createTaskRepository } from "../tasks/repository";
import { getScheduleGateway, type ScheduleGateway, type ScheduleSnapshot } from "./client";

export type ScheduleServiceDeps = {
  gateway: () => Promise<ScheduleGateway>;
  openDb: () => Promise<DbExecutor>;
  now?: () => number;
};

const MINUTE_MS = 60_000;

const EMPTY: ScheduledStatusUpdate = { status: "none", fireAt: null, runId: null, draft: null, fallback: false, error: null };

const pending = (status: "scheduled" | "running", fireAt: number): ScheduledStatusUpdate =>
  ({ ...EMPTY, status, fireAt: new Date(fireAt).toISOString() });

export const createScheduleService = ({ gateway, openDb, now = Date.now }: ScheduleServiceDeps) => {
  const toView = async (taskId: string, snapshot: ScheduleSnapshot | null): Promise<ScheduledStatusUpdate> => {
    if (!snapshot) return EMPTY;
    switch (snapshot.status) {
      case "scheduled":
      case "running":
        return pending(snapshot.status, snapshot.fireAt);
      case "cancelled":
        return { ...EMPTY, status: "cancelled" };
      case "failed":
        return { ...EMPTY, status: "failed", error: snapshot.error };
      case "completed": {
        const { runId, status } = snapshot.result;
        const run = await createAgentRunRepository(await openDb()).getRun(runId);
        const draft = StatusUpdateSchema.safeParse(run?.taskId === taskId ? run.result : null);
        return draft.success
          ? { ...EMPTY, status: "completed", runId, draft: draft.data, fallback: status === "fallback" }
          : { ...EMPTY, status: "failed", error: "Чернетку не знайдено" };
      }
    }
  };

  return {
    /** Контекст задачі агент бере в момент спрацювання; тут перевіряємо лише, що задача існує. */
    schedule: async (taskId: string, body: unknown) => {
      const { tone, serious, delayMinutes } = ScheduleStatusUpdateInputSchema.parse(body);
      const temporal = await gateway();
      if (!await createTaskRepository(await openDb()).getTaskRow(taskId)) throw new NotFoundError("Задачу не знайдено");
      const fireAt = now() + delayMinutes * MINUTE_MS;
      await temporal.start({ job: { taskId, tone, serious: serious ?? false }, fireAt });
      return pending("scheduled", fireAt);
    },

    get: async (taskId: string) => toView(taskId, await (await gateway()).read(taskId)),

    reschedule: async (taskId: string, body: unknown) => {
      const { delayMinutes } = RescheduleStatusUpdateInputSchema.parse(body);
      const state = await (await gateway()).reschedule(taskId, delayMinutes * MINUTE_MS);
      return pending("scheduled", state.fireAt);
    },

    cancel: async (taskId: string): Promise<ScheduledStatusUpdate> => {
      await (await gateway()).cancel(taskId);
      return { ...EMPTY, status: "cancelled" };
    },
  };
};

export const getScheduleService = () => createScheduleService({
  gateway: getScheduleGateway,
  openDb: async () => (await getDb()).db,
});
