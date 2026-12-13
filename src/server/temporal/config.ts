import "server-only";
import { AppError } from "@/shared/api/errors";
import { getServerEnv } from "@/shared/config/env";

export const WORKFLOW_TYPE = "scheduledStatusUpdateWorkflow";
/** Скільки API чекає на Temporal, перш ніж віддати 503. */
export const TEMPORAL_RPC_TIMEOUT_MS = 5_000;

export const statusUpdateWorkflowId = (taskId: string) => `status-update:${taskId}`;

export const temporalUnavailable = () =>
  new AppError("TEMPORAL_UNAVAILABLE", 503, "Відкладені апдейти недоступні: немає зв’язку з Temporal або worker не запущений");

export type TemporalConfig = { address: string; namespace: string; taskQueue: string };

/** Без `TEMPORAL_ADDRESS` функція вимкнена → 503. */
export const getTemporalConfig = (): TemporalConfig => {
  const { TEMPORAL_ADDRESS, TEMPORAL_NAMESPACE, TEMPORAL_TASK_QUEUE } = getServerEnv();
  if (!TEMPORAL_ADDRESS) {
    throw new AppError("TEMPORAL_DISABLED", 503, "Відкладені апдейти вимкнені: TEMPORAL_ADDRESS не заданий");
  }
  return { address: TEMPORAL_ADDRESS, namespace: TEMPORAL_NAMESPACE, taskQueue: TEMPORAL_TASK_QUEUE };
};
