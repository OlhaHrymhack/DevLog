import { MockActivityEnvironment } from "@temporalio/testing";
import OpenAI from "openai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAgentQuotaRepository, AGENT_RUN_QUOTA } from "../agentQuota/repository";
import * as runsRepository from "../agentRuns/repository";
import { createTestDb, NOW, type TestDb } from "../agents/core/__tests__/echoAgent";
import type { ModelClient } from "../agents/core/types";
import { createLogger, logger } from "../logger";
import { createStatusUpdateActivities, parseRetryAfter, type ActivityDeps } from "./activities";
import type { StatusUpdateJob } from "./types";

const DEMO_ENV = { aiMode: "demo", OPENAI_API_KEY: undefined, OPENAI_MODEL: "test" } as const;
const silent = createLogger({ level: "silent", destination: { write: () => undefined } });
const JOB: StatusUpdateJob = { taskId: "t9", tone: "team", serious: false };

let db: TestDb;

beforeEach(async () => {
  db = await createTestDb();
  vi.spyOn(logger, "info").mockImplementation(() => undefined);
  vi.spyOn(logger, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  db.connection.close();
  vi.restoreAllMocks();
});

const run = (deps: ActivityDeps = {}, job: StatusUpdateJob = JOB) => {
  const activities = createStatusUpdateActivities({
    getEnv: () => DEMO_ENV, openDb: async () => db.connection.db, now: () => NOW, logger: silent, ...deps,
  });
  return new MockActivityEnvironment().run(activities.generateStatusUpdate, job);
};

const failingClient = (error: Error): ModelClient => ({ provider: "openai", create: async () => { throw error; } });
const apiError = (status: number, headers: Record<string, string> = {}) =>
  OpenAI.APIError.generate(status, {}, "provider error", new Headers(headers));
const used = async () => createAgentQuotaRepository(db.connection.db).getUsage("status-update");

describe("activity статус-апдейту", () => {
  it("DEV-020 AC-7: demo-режим без OPENAI_API_KEY повертає лише runId і статус, квоту без прапорця не чіпає", async () => {
    const outcome = await run();
    const [saved] = await db.listRuns();
    expect(outcome).toEqual({ runId: saved?.id, status: "result" });
    expect(saved?.mode).toBe("demo");
    expect(await used()).toBe(0);
  });

  it("DEV-020 AC-7: з увімкненою квотою кожен запуск резервує спробу", async () => {
    await run({ getEnv: () => ({ ...DEMO_ENV, agentQuota: true }) });
    await run({ getEnv: () => ({ ...DEMO_ENV, agentQuota: true }) });
    expect(await used()).toBe(2);
  });

  it("DEV-020 AC-4: вичерпана квота — non-retryable, агент не запускається", async () => {
    const quota = createAgentQuotaRepository(db.connection.db);
    for (let index = 0; index < AGENT_RUN_QUOTA; index += 1) await quota.reserve("status-update");
    await expect(run({ getEnv: () => ({ ...DEMO_ENV, agentQuota: true }) }))
      .rejects.toMatchObject({ type: "AGENT_QUOTA_EXHAUSTED", nonRetryable: true });
    expect(await db.listRuns()).toHaveLength(0);
  });

  it("DEV-020 AC-4: задачі немає — non-retryable без витрати квоти", async () => {
    await expect(run({ getEnv: () => ({ ...DEMO_ENV, agentQuota: true }) }, { ...JOB, taskId: "missing" }))
      .rejects.toMatchObject({ type: "TASK_NOT_FOUND", nonRetryable: true });
    expect(await used()).toBe(0);
  });

  it("DEV-020 AC-4: 429 повторюється з затримкою з Retry-After", async () => {
    await expect(run({ createClient: () => failingClient(apiError(429, { "retry-after": "7" })) }))
      .rejects.toMatchObject({ type: "PROVIDER_RATE_LIMIT", nonRetryable: false, nextRetryDelay: 7000 });
  });

  it.each([400, 401, 403])("DEV-020 AC-4: %i від провайдера не повторюється", async (status) => {
    await expect(run({ createClient: () => failingClient(apiError(status)) }))
      .rejects.toMatchObject({ type: "PROVIDER_REJECTED", nonRetryable: true });
  });

  it.each([["500", apiError(500)], ["мережа", new OpenAI.APIConnectionError({ message: "offline" })]])(
    "DEV-020 AC-4: %s — тимчасова помилка з backoff workflow", async (_name, error) => {
      await expect(run({ createClient: () => failingClient(error) }))
        .rejects.toMatchObject({ type: "PROVIDER_UNAVAILABLE", nonRetryable: false, nextRetryDelay: undefined });
    },
  );

  it("DEV-020 AC-4: refusal моделі — fallback, тобто успіх", async () => {
    const refusing: ModelClient = { provider: "openai", create: async () => ({ stop: "refusal", toolCalls: [], text: "" }) };
    await expect(run({ createClient: () => refusing })).resolves.toMatchObject({ status: "fallback" });
  });

  it("DEV-020 AC-4: текст внутрішньої помилки не виходить з activity, а спроба лишається повторюваною", async () => {
    const failure = await run({ openDb: async () => { throw new Error("libsql://secret-host SELECT * FROM tasks"); } })
      .catch((error: unknown) => error);
    expect(failure).toMatchObject({ type: "INTERNAL", nonRetryable: false, message: "Внутрішня помилка worker-а" });
    expect(JSON.stringify(failure, Object.getOwnPropertyNames(failure))).not.toContain("secret-host");
  });

  it("DEV-020 AC-4: незбережена чернетка — тимчасовий збій, а не успіх", async () => {
    vi.spyOn(runsRepository, "createAgentRunRepository").mockReturnValue({ ...db.runs, finishRun: async () => { throw new Error("disk full"); } });
    await expect(run()).rejects.toMatchObject({ type: "DRAFT_NOT_SAVED", nonRetryable: false });
  });

  it("DEV-020 AC-4: Retry-After читається як секунди або HTTP-дата", () => {
    const now = Date.parse("2026-12-12T10:00:00Z");
    expect(parseRetryAfter("7", now)).toBe(7000);
    expect(parseRetryAfter("Sat, 12 Dec 2026 10:00:30 GMT", now)).toBe(30_000);
    expect(parseRetryAfter("86400", now)).toBe(15 * 60_000);
    expect(parseRetryAfter("soon", now)).toBeUndefined();
    expect(parseRetryAfter(null, now)).toBeUndefined();
  });
});
