import "server-only";
import { Context } from "@temporalio/activity";
import { ApplicationFailure } from "@temporalio/common";
import type { Logger } from "pino";
import { MAX_AGENT_STEPS, StatusUpdateInputSchema } from "@/entities/agentRun";
import { AppError } from "@/shared/api/errors";
import { getServerEnv, type ServerEnv } from "@/shared/config/env";
import { reserveAgentQuota } from "../agentQuota/reserve";
import { createAgentRunRepository } from "../agentRuns/repository";
import { selectModelClient } from "../agents/core/modelClient";
import { createAgentContext } from "../agents/core/readTools";
import { AGENT_ERRORS, runAgent } from "../agents/core/runAgent";
import type { ModelClient, ScriptedTurn } from "../agents/core/types";
import { statusUpdateAgent } from "../agents/statusUpdate/statusUpdateAgent";
import { getDb, type DbExecutor } from "../db/client";
import { logger as appLogger } from "../logger";
import { createTaskRepository } from "../tasks/repository";
import type { StatusUpdateActivities, StatusUpdateJob } from "./types";

/** Помилки запиту, які повтор не виправить. 429, 5xx і мережа повторюються. */
const PERMANENT_STATUSES = [400, 401, 403, 404, 422];
const MAX_RETRY_AFTER_MS = 15 * 60_000;

type ProviderError = { status?: number; retryAfterMs?: number };

type ActivityEnv = Pick<ServerEnv, "aiMode" | "OPENAI_API_KEY" | "OPENAI_MODEL">
  & Partial<Pick<ServerEnv, "AGENT_MAX_STEPS" | "OPENAI_MAX_OUTPUT_TOKENS" | "agentQuota">>;

export type ActivityDeps = {
  getEnv?: () => ActivityEnv;
  openDb?: () => Promise<DbExecutor>;
  createClient?: (env: ActivityEnv, script: () => readonly ScriptedTurn[]) => ModelClient;
  now?: () => Date;
  logger?: Logger;
};

/** `Retry-After`: секунди або HTTP-дата. */
export const parseRetryAfter = (value: string | null | undefined, now = Date.now()): number | undefined => {
  if (!value) return undefined;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, MAX_RETRY_AFTER_MS) : undefined;
};

const describeProviderError = (error: unknown): ProviderError => {
  if (!(error instanceof Error)) return {};
  const status = "status" in error && typeof error.status === "number" ? error.status : undefined;
  const headers = "headers" in error && error.headers instanceof Headers ? error.headers : undefined;
  return { status, retryAfterMs: parseRetryAfter(headers?.get("retry-after")) };
};

/** `runAgent` зводить збій провайдера до загальної помилки, тож статус запам'ятовуємо тут; ядро не змінюється. */
const recordingClient = (client: ModelClient, record: (error: ProviderError) => void): ModelClient => ({
  provider: client.provider,
  create: async (request) => {
    try {
      return await client.create(request);
    } catch (error) {
      record(describeProviderError(error));
      throw error;
    }
  },
});

const permanent = (message: string, type: string) => ApplicationFailure.create({ message, type, nonRetryable: true });
const transient = (message: string, type: string, delayMs?: number) =>
  ApplicationFailure.create({ message, type, nextRetryDelay: delayMs });

export const toProviderFailure = ({ status, retryAfterMs }: ProviderError): ApplicationFailure => {
  if (status === 429) return transient("Провайдер AI обмежив кількість запитів (429)", "PROVIDER_RATE_LIMIT", retryAfterMs);
  if (status !== undefined && PERMANENT_STATUSES.includes(status)) return permanent(`Провайдер AI відхилив запит (${status})`, "PROVIDER_REJECTED");
  return transient(AGENT_ERRORS.model.message, "PROVIDER_UNAVAILABLE");
};

/**
 * Temporal серіалізує message будь-якої помилки в історію, а API віддає його клієнту. Тож назовні йдуть лише
 * наші `ApplicationFailure`; текст несподіваних помилок (SQL, шляхи, URL) замінюється загальним.
 */
const hideInternalErrors = <Args extends unknown[], Result>(log: Logger, work: (...args: Args) => Promise<Result>) =>
  async (...args: Args): Promise<Result> => {
    try {
      return await work(...args);
    } catch (error) {
      if (error instanceof ApplicationFailure) throw error;
      log.error({ errorName: error instanceof Error ? error.name : "unknown" }, "Status update activity failed");
      throw transient("Внутрішня помилка worker-а", "INTERNAL");
    }
  };

export const createStatusUpdateActivities = (deps: ActivityDeps = {}): StatusUpdateActivities => ({
  /** Обходить HTTP-роут, тому сама перевіряє задачу й резервує квоту. Кожна спроба — окремий запуск і окрема квота. */
  generateStatusUpdate: hideInternalErrors(deps.logger ?? appLogger, async (job: StatusUpdateJob) => {
    const input = StatusUpdateInputSchema.parse(job);
    const env = deps.getEnv?.() ?? getServerEnv();
    const log = deps.logger ?? appLogger;
    const db = await (deps.openDb?.() ?? getDb().then((connection) => connection.db));
    const assertTask = async (connection: DbExecutor) => {
      if (!await createTaskRepository(connection).getTaskRow(input.taskId)) throw permanent("Задачу не знайдено", "TASK_NOT_FOUND");
    };
    await assertTask(db);
    if (env.agentQuota) {
      try {
        await reserveAgentQuota(statusUpdateAgent.kind, () => db, log);
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        throw error.status === 429 ? permanent(error.message, error.code) : transient(error.message, error.code);
      }
    }

    const context = await createAgentContext(db, deps.now?.() ?? new Date());
    const client = (deps.createClient ?? selectModelClient)(env, () => statusUpdateAgent.mockScript(input, context));
    let providerError: ProviderError = {};
    let runId: string | undefined;
    const runs = createAgentRunRepository(db);
    const outcome = await runAgent(statusUpdateAgent, input, {
      client: recordingClient(client, (error) => { providerError = error; }),
      mode: client.provider === "openai" ? "live" : "demo",
      signal: Context.current().cancellationSignal,
      onEvent: (event) => { if (event.type === "run") runId = event.runId; },
      context,
      runs,
      maxSteps: Math.min(env.AGENT_MAX_STEPS ?? MAX_AGENT_STEPS, MAX_AGENT_STEPS),
      logger: deps.logger,
    });

    // Текст чернетки лишається в `agent_runs`: в історію Temporal потрапляють тільки id і статус.
    if (runId && (outcome.status === "result" || outcome.status === "fallback")) {
      // `runAgent` лише логує збій запису результату; без нього чернетки не буде, тож це не успіх.
      if ((await runs.getRun(runId))?.status !== outcome.status) throw transient("Не вдалося зберегти чернетку", "DRAFT_NOT_SAVED");
      return { runId, status: outcome.status };
    }
    if (outcome.status === "error" && outcome.error.code === AGENT_ERRORS.fallback.code) {
      throw permanent(outcome.error.message, outcome.error.code);
    }
    throw toProviderFailure(providerError);
  }),
});
