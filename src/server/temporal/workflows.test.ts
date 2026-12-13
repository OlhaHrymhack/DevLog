import { fileURLToPath } from "node:url";
import { TestWorkflowEnvironment } from "@temporalio/testing";
import { bundleWorkflowCode, DefaultLogger, Runtime, Worker, type WorkflowBundle } from "@temporalio/worker";
import { ApplicationFailure } from "@temporalio/common";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { StatusUpdateSchema } from "@/entities/agentRun";
import { createTestDb, NOW } from "../agents/core/__tests__/echoAgent";
import { createLogger, logger } from "../logger";
import { createStatusUpdateActivities } from "./activities";
import { createScheduleGateway, type ScheduleGateway } from "./client";
import type { StatusUpdateActivities, StatusUpdateJob } from "./types";

const TASK_QUEUE = "devlog-test";
const MINUTE = 60_000;
const silent = createLogger({ level: "silent", destination: { write: () => undefined } });

let env: TestWorkflowEnvironment;
let bundle: WorkflowBundle;
let gateway: ScheduleGateway;

beforeAll(async () => {
  Runtime.install({ logger: new DefaultLogger("ERROR") });
  env = await TestWorkflowEnvironment.createTimeSkipping();
  bundle = await bundleWorkflowCode({ workflowsPath: fileURLToPath(new URL("./workflows.ts", import.meta.url)) });
  gateway = createScheduleGateway(env.client, { namespace: env.namespace ?? "default", taskQueue: TASK_QUEUE });
}, 120_000);

afterAll(async () => {
  await env?.teardown();
});

beforeEach(() => {
  vi.spyOn(logger, "info").mockImplementation(() => undefined);
  vi.spyOn(logger, "error").mockImplementation(() => undefined);
});

const job = (taskId: string): StatusUpdateJob => ({ taskId, tone: "team", serious: false });
const stub = () => vi.fn<StatusUpdateActivities["generateStatusUpdate"]>(async () => ({ runId: "run-1", status: "result" }));

/** Ширший за `gateway.start`: тестовий сервер не повідомляє про poller-ів одразу. */
const startAt = async (taskId: string, delayMs: number) => {
  const fireAt = await env.currentTimeMs() + delayMs;
  await env.client.workflow.start("scheduledStatusUpdateWorkflow", {
    workflowId: `status-update:${taskId}`, taskQueue: TASK_QUEUE, args: [{ job: job(taskId), fireAt }],
  });
  return fireAt;
};

const withWorker = async (activities: StatusUpdateActivities, scenario: () => Promise<void>) => {
  const worker = await Worker.create({
    connection: env.nativeConnection, namespace: env.namespace, taskQueue: TASK_QUEUE, workflowBundle: bundle, activities,
  });
  await worker.runUntil(scenario);
};

const result = (taskId: string) => env.client.workflow.getHandle(`status-update:${taskId}`).result();

describe("відкладений статус-апдейт: workflow", () => {
  it("DEV-020 AC-1: агент C запускається лише після затримки, чернетка зберігається в agent_runs", async () => {
    const db = await createTestDb();
    const activities = createStatusUpdateActivities({
      getEnv: () => ({ aiMode: "demo", OPENAI_API_KEY: undefined, OPENAI_MODEL: "test" }),
      openDb: async () => db.connection.db,
      now: () => NOW,
      logger: silent,
    });
    await withWorker(activities, async () => {
      await startAt("t9", 5 * MINUTE);
      await env.sleep(4 * MINUTE);
      expect(await gateway.read("t9")).toMatchObject({ status: "scheduled" });
      expect(await db.listRuns()).toHaveLength(0);

      await env.sleep(2 * MINUTE);
      const state = await result("t9");
      expect(state).toMatchObject({ status: "completed", result: { status: "result" } });
      const [run] = await db.listRuns();
      expect(run).toMatchObject({ kind: "status-update", taskId: "t9", status: "result", id: state.result.runId });
      expect(StatusUpdateSchema.parse(run?.resultJson).tone).toBe("team");
      expect(await gateway.read("t9")).toEqual({ status: "completed", result: state.result });
    });
    db.connection.close();
  }, 60_000);

  it("DEV-020 AC-2: перенос зсуває спрацювання", async () => {
    const generate = stub();
    await withWorker({ generateStatusUpdate: generate }, async () => {
      await startAt("move", 5 * MINUTE);
      const moved = await gateway.reschedule("move", 30 * MINUTE);
      expect(moved.status).toBe("scheduled");

      await env.sleep(10 * MINUTE);
      expect(generate).not.toHaveBeenCalled();
      expect(await gateway.read("move")).toEqual({ status: "scheduled", fireAt: moved.fireAt });

      await env.sleep(25 * MINUTE);
      await result("move");
      expect(generate).toHaveBeenCalledTimes(1);
    });
  }, 60_000);

  it("DEV-020 AC-2: перенос на раніший час спрацьовує за новим дедлайном", async () => {
    const generate = stub();
    await withWorker({ generateStatusUpdate: generate }, async () => {
      await startAt("earlier", 60 * MINUTE);
      await gateway.reschedule("earlier", MINUTE);
      await env.sleep(2 * MINUTE);
      expect(generate).toHaveBeenCalledTimes(1);
      await result("earlier");
    });
  }, 60_000);

  it("DEV-020 AC-2: перенос і скасування після запуску агента відхиляються (409)", async () => {
    let release = () => {};
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    let started = () => {};
    const running = new Promise<void>((resolve) => { started = resolve; });
    const generate = vi.fn<StatusUpdateActivities["generateStatusUpdate"]>(async () => {
      started();
      await blocked;
      return { runId: "run-2", status: "result" };
    });
    await withWorker({ generateStatusUpdate: generate }, async () => {
      // Поки activity виконується, тестовий сервер не перемотує час, тому чекаємо коротку реальну затримку.
      await startAt("late", 1_000);
      await running;
      expect(await gateway.read("late")).toMatchObject({ status: "running" });
      await expect(gateway.reschedule("late", MINUTE)).rejects.toMatchObject({ status: 409, code: "NOT_SCHEDULED" });
      await expect(gateway.cancel("late")).rejects.toMatchObject({ status: 409, code: "NOT_SCHEDULED" });
      release();
      await result("late");
      await expect(gateway.reschedule("late", MINUTE)).rejects.toMatchObject({ status: 409 });
    });
  }, 60_000);

  it("DEV-020 AC-3: скасування завершує workflow без виклику агента", async () => {
    const generate = stub();
    await withWorker({ generateStatusUpdate: generate }, async () => {
      await startAt("cancel", 5 * MINUTE);
      await gateway.cancel("cancel");
      expect(await result("cancel")).toMatchObject({ status: "cancelled", result: null });
      await env.sleep(10 * MINUTE);
      expect(generate).not.toHaveBeenCalled();
      expect(await gateway.read("cancel")).toEqual({ status: "cancelled" });
    });
  }, 60_000);

  it("DEV-020 AC-4: тимчасова помилка повторюється, доки не вдасться", async () => {
    const generate = stub().mockRejectedValueOnce(ApplicationFailure.create({ message: "429", type: "PROVIDER_RATE_LIMIT", nextRetryDelay: 30_000 }));
    await withWorker({ generateStatusUpdate: generate }, async () => {
      await startAt("flaky", MINUTE);
      expect(await result("flaky")).toMatchObject({ status: "completed" });
      expect(generate).toHaveBeenCalledTimes(2);
    });
  }, 60_000);

  it("DEV-020 AC-4: non-retryable не повторюється, а тимчасова — не більше 3 спроб", async () => {
    const rejected = stub().mockRejectedValue(ApplicationFailure.create({ message: "Задачу не знайдено", nonRetryable: true }));
    await withWorker({ generateStatusUpdate: rejected }, async () => {
      await startAt("gone", MINUTE);
      await expect(result("gone")).rejects.toThrow();
      expect(rejected).toHaveBeenCalledTimes(1);
      expect(await gateway.read("gone")).toEqual({ status: "failed", error: "Задачу не знайдено" });
    });
    const down = stub().mockRejectedValue(ApplicationFailure.create({ message: "Провайдер недоступний" }));
    await withWorker({ generateStatusUpdate: down }, async () => {
      await startAt("down", MINUTE);
      await expect(result("down")).rejects.toThrow();
      expect(down).toHaveBeenCalledTimes(3);
    });
  }, 60_000);

  it("DEV-020 AC-5: для незапланованої задачі — null при читанні і 404 при переносі чи скасуванні", async () => {
    expect(await gateway.read("never")).toBeNull();
    await expect(gateway.reschedule("never", MINUTE)).rejects.toMatchObject({ status: 404 });
    await expect(gateway.cancel("never")).rejects.toMatchObject({ status: 404 });
  });
});

/** Poller-ів task queue повідомляє лише справжній dev-сервер, тому `gateway.start` перевіряється на ньому. */
describe("відкладений статус-апдейт: старт на dev-сервері", () => {
  let local: TestWorkflowEnvironment;

  beforeAll(async () => {
    local = await TestWorkflowEnvironment.createLocal();
  }, 120_000);

  afterAll(async () => {
    await local?.teardown();
  });

  it("DEV-020 AC-5: start без worker-а → 503, повторний start під час очікування → 409", async () => {
    const namespace = local.namespace ?? "default";
    const idle = createScheduleGateway(local.client, { namespace, taskQueue: "nobody-listens" });
    const started = createScheduleGateway(local.client, { namespace, taskQueue: TASK_QUEUE });
    const params = { job: job("start"), fireAt: Date.now() + 60 * MINUTE };
    await expect(idle.start(params)).rejects.toMatchObject({ status: 503, code: "TEMPORAL_UNAVAILABLE" });
    expect(await idle.read("start")).toBeNull();

    const worker = await Worker.create({
      connection: local.nativeConnection, namespace, taskQueue: TASK_QUEUE, workflowBundle: bundle,
      activities: { generateStatusUpdate: stub() },
    });
    await worker.runUntil(async () => {
      await vi.waitFor(() => started.start(params), { timeout: 10_000, interval: 200 });
      await expect(started.start(params)).rejects.toMatchObject({ status: 409, code: "ALREADY_SCHEDULED" });
      expect(await started.read("start")).toEqual({ status: "scheduled", fireAt: params.fireAt });
      await started.cancel("start");
    });
  }, 60_000);
});
