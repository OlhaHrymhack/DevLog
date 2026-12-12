import { ApplicationFailure, condition, defineQuery, defineUpdate, proxyActivities, setHandler } from "@temporalio/workflow";
import type { ScheduledStatusUpdateParams, ScheduleState, StatusUpdateActivities } from "./types";

// Код workflow детермінований: жодних БД, мережі чи `server-only`. `Date.now()` у SDK відтворюється з історії.

export const stateQuery = defineQuery<ScheduleState>("state");
export const rescheduleUpdate = defineUpdate<ScheduleState, [delayMs: number]>("reschedule");
export const cancelUpdate = defineUpdate<ScheduleState>("cancel");

const { generateStatusUpdate } = proxyActivities<StatusUpdateActivities>({
  // Дедлайн запуску агента — 120 с, запас на БД і квоту.
  startToCloseTimeout: "150 seconds",
  // `Retry-After` провайдера activity передає через `nextRetryDelay`; він має пріоритет над backoff.
  retry: { maximumAttempts: 3, initialInterval: "5 seconds", backoffCoefficient: 2 },
});

/** Updatable Timer: чекає до абсолютного дедлайну, який можна перенести або скасувати, і запускає агента C. */
export const scheduledStatusUpdateWorkflow = async ({ job, fireAt }: ScheduledStatusUpdateParams): Promise<ScheduleState> => {
  let state: ScheduleState = { status: "scheduled", fireAt, result: null };
  /** Параметри ігноруються: сигнатура підходить validator-у будь-якого update. */
  const validator: (...args: unknown[]) => void = () => {
    if (state.status !== "scheduled") throw ApplicationFailure.nonRetryable("Агент уже запущений", "NOT_SCHEDULED");
  };

  setHandler(stateQuery, () => state);
  setHandler(rescheduleUpdate, (delayMs) => {
    state = { ...state, fireAt: Date.now() + delayMs };
    return state;
  }, { validator });
  setHandler(cancelUpdate, () => {
    state = { ...state, status: "cancelled" };
    return state;
  }, { validator });

  while (state.status === "scheduled" && state.fireAt > Date.now()) {
    const armedFor = state.fireAt;
    // Прокидається на дедлайні або коли update змінив його чи скасував очікування.
    await condition(() => state.status !== "scheduled" || state.fireAt !== armedFor, armedFor - Date.now());
  }
  if (state.status === "cancelled") return state;

  state = { ...state, status: "running" };
  const result = await generateStatusUpdate(job);
  state = { ...state, status: "completed", result };
  return state;
};
