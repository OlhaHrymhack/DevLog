import "server-only";
import {
  Client, Connection, WorkflowExecutionAlreadyStartedError, WorkflowFailedError, WorkflowNotFoundError,
  WorkflowUpdateFailedError,
} from "@temporalio/client";
import { AppError, NotFoundError } from "@/shared/api/errors";
import { logger } from "../logger";
import {
  getTemporalConfig, statusUpdateWorkflowId, TEMPORAL_RPC_TIMEOUT_MS, temporalUnavailable, WORKFLOW_TYPE,
  type TemporalConfig,
} from "./config";
import type { ScheduledStatusUpdateParams, ScheduleState, StatusUpdateJobResult } from "./types";

export type ScheduleSnapshot =
  | { status: "scheduled" | "running"; fireAt: number }
  | { status: "cancelled" }
  | { status: "completed"; result: StatusUpdateJobResult }
  | { status: "failed"; error: string };

export type ScheduleGateway = {
  start: (params: ScheduledStatusUpdateParams) => Promise<void>;
  /** `null` — для задачі нічого не планували (або історію вже видалено). */
  read: (taskId: string) => Promise<ScheduleSnapshot | null>;
  reschedule: (taskId: string, delayMs: number) => Promise<ScheduleState>;
  cancel: (taskId: string) => Promise<void>;
};

const ALREADY_SCHEDULED = () => new AppError("ALREADY_SCHEDULED", 409, "Апдейт для цієї задачі вже заплановано");
const NOT_SCHEDULED = () => new AppError("NOT_SCHEDULED", 409, "Агент уже запущений або очікування завершене");
const NOTHING_SCHEDULED = () => new NotFoundError("Запланованого апдейту немає");

/** Причина падіння workflow: повідомлення з activity безпечні (складаємо їх самі). */
const failureMessage = (error: unknown): string => {
  const cause = error instanceof WorkflowFailedError ? error.cause?.cause : undefined;
  return cause instanceof Error ? cause.message : "Агент не зміг підготувати апдейт";
};

export const createScheduleGateway = (
  client: Client,
  { namespace, taskQueue }: Pick<TemporalConfig, "namespace" | "taskQueue">,
): ScheduleGateway => {
  const handle = (taskId: string) => client.workflow.getHandle(statusUpdateWorkflowId(taskId));

  /** Очікувані відмови проходять як є; все інше (немає зв’язку, дедлайн) → 503 без деталей у відповіді. */
  const call = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await client.withDeadline(Date.now() + TEMPORAL_RPC_TIMEOUT_MS, work);
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error instanceof WorkflowExecutionAlreadyStartedError) throw ALREADY_SCHEDULED();
      if (error instanceof WorkflowUpdateFailedError) throw NOT_SCHEDULED();
      if (error instanceof WorkflowNotFoundError) throw NOT_SCHEDULED();
      logger.error({ errorName: error instanceof Error ? error.name : "unknown" }, "Temporal request failed");
      throw temporalUnavailable();
    }
  };

  const describe = async (taskId: string) => {
    try {
      return await handle(taskId).describe();
    } catch (error) {
      if (error instanceof WorkflowNotFoundError) return null;
      throw error;
    }
  };

  const assertPending = async (taskId: string) => {
    const description = await describe(taskId);
    if (!description) throw NOTHING_SCHEDULED();
    if (description.status.name !== "RUNNING") throw NOT_SCHEDULED();
  };

  /** Без worker-а таймер ніхто не обслужить, тому новий запуск не приймаємо. */
  const assertWorker = async () => {
    const { pollers } = await client.workflowService.describeTaskQueue({
      namespace, taskQueue: { name: taskQueue }, taskQueueType: 1,
    });
    if (!pollers?.length) throw temporalUnavailable();
  };

  return {
    start: (params) => call(async () => {
      await assertWorker();
      await client.workflow.start(WORKFLOW_TYPE, {
        workflowId: statusUpdateWorkflowId(params.job.taskId), taskQueue, args: [params],
      });
    }),

    read: (taskId) => call(async (): Promise<ScheduleSnapshot | null> => {
      const description = await describe(taskId);
      if (!description) return null;
      const { name } = description.status;
      if (name === "RUNNING") {
        const state = await handle(taskId).query<ScheduleState>("state");
        return state.status === "scheduled" || state.status === "running"
          ? { status: state.status, fireAt: state.fireAt }
          : { status: "running", fireAt: state.fireAt };
      }
      if (name === "CANCELLED" || name === "TERMINATED") return { status: "cancelled" };
      // Завершені запуски читаються з історії, worker для цього не потрібен.
      try {
        const state: ScheduleState = await handle(taskId).result();
        return state.result ? { status: "completed", result: state.result } : { status: "cancelled" };
      } catch (error) {
        if (!(error instanceof WorkflowFailedError)) throw error;
        return { status: "failed", error: failureMessage(error) };
      }
    }),

    reschedule: (taskId, delayMs) => call(async () => {
      await assertPending(taskId);
      return handle(taskId).executeUpdate<ScheduleState, [number]>("reschedule", { args: [delayMs] });
    }),

    cancel: (taskId) => call(async () => {
      await assertPending(taskId);
      await handle(taskId).executeUpdate<ScheduleState, []>("cancel");
    }),
  };
};

declare global {
  var __devlogTemporal: Promise<Client> | undefined;
}

/** Одне з'єднання на процес; невдале підключення не кешується. */
const connect = ({ address, namespace }: TemporalConfig): Promise<Client> => {
  if (!globalThis.__devlogTemporal) {
    const opening = Connection.connect({ address, connectTimeout: TEMPORAL_RPC_TIMEOUT_MS })
      .then((connection) => new Client({ connection, namespace }));
    globalThis.__devlogTemporal = opening;
    opening.catch(() => {
      if (globalThis.__devlogTemporal === opening) globalThis.__devlogTemporal = undefined;
    });
  }
  return globalThis.__devlogTemporal;
};

export const getScheduleGateway = async (): Promise<ScheduleGateway> => {
  const config = getTemporalConfig();
  try {
    return createScheduleGateway(await connect(config), config);
  } catch (error) {
    logger.error({ errorName: error instanceof Error ? error.name : "unknown" }, "Temporal connection failed");
    throw temporalUnavailable();
  }
};
