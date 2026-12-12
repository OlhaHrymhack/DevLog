import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE, GET, PATCH, POST } from "./route";
import { GET as health } from "@/app/api/health/route";
import { AppError, NotFoundError } from "@/shared/api/errors";
import * as config from "@/shared/config/env";
import { createTestDb, type TestDb } from "@/server/agents/core/__tests__/echoAgent";
import * as dbClient from "@/server/db/client";
import { logger } from "@/server/logger";
import * as temporal from "@/server/temporal/client";

const baseEnv = config.parseServerEnv({ AI_MODE: "demo", DATABASE_URL: ":memory:" });

let db: TestDb;
let gateway: { [Key in keyof temporal.ScheduleGateway]: ReturnType<typeof vi.fn<temporal.ScheduleGateway[Key]>> };

beforeEach(async () => {
  db = await createTestDb();
  gateway = {
    start: vi.fn<temporal.ScheduleGateway["start"]>(async () => undefined),
    read: vi.fn<temporal.ScheduleGateway["read"]>(async () => null),
    reschedule: vi.fn<temporal.ScheduleGateway["reschedule"]>(async (_id, delayMs) => ({ status: "scheduled", fireAt: delayMs, result: null })),
    cancel: vi.fn<temporal.ScheduleGateway["cancel"]>(async () => undefined),
  };
  vi.spyOn(dbClient, "getDb").mockResolvedValue(db.connection);
  vi.spyOn(temporal, "getScheduleGateway").mockResolvedValue(gateway);
  vi.spyOn(logger, "info").mockImplementation(() => undefined);
  vi.spyOn(logger, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  db.connection.close();
  vi.restoreAllMocks();
});

type Handler = typeof POST;
const call = async (handler: Handler, method: string, body?: unknown, id = "t9") => {
  const response = await handler(new Request(`http://localhost/api/tasks/${id}/status-update/schedule`, {
    method, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  }), { params: Promise.resolve({ id }) });
  return { status: response.status, body: await response.json() };
};

describe("API відкладеного апдейту", () => {
  it("DEV-020 AC-5: POST з типовою затримкою 5 хв → 201 scheduled", async () => {
    const before = Date.now();
    const { status, body } = await call(POST, "POST", { tone: "team" });
    expect(status).toBe(201);
    expect(body.data).toMatchObject({ status: "scheduled", draft: null });
    expect(Date.parse(body.data.fireAt) - before).toBeGreaterThanOrEqual(5 * 60_000);
    expect(gateway.start).toHaveBeenCalledWith({ job: { taskId: "t9", tone: "team", serious: false }, fireAt: Date.parse(body.data.fireAt) });
  });

  it.each([
    ["без tone", {}],
    ["0 хвилин", { tone: "team", delayMinutes: 0 }],
    ["1441 хвилина", { tone: "team", delayMinutes: 1441 }],
    ["гумор у серйозному режимі", { tone: "humor", serious: true }],
    ["зайве поле", { tone: "team", taskId: "t1" }],
    ["не JSON", "{"],
  ])("DEV-020 AC-5: POST %s → 400 VALIDATION_ERROR", async (_name, input) => {
    const { status, body } = await call(POST, "POST", input);
    expect(status).toBe(400);
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(gateway.start).not.toHaveBeenCalled();
  });

  it("DEV-020 AC-5: POST на неіснуючу задачу → 404, повторний під час очікування → 409", async () => {
    expect(await call(POST, "POST", { tone: "team" }, "missing")).toMatchObject({ status: 404, body: { error: { code: "NOT_FOUND" } } });
    gateway.start.mockRejectedValueOnce(new AppError("ALREADY_SCHEDULED", 409, "вже"));
    expect(await call(POST, "POST", { tone: "team" })).toMatchObject({ status: 409, body: { error: { code: "ALREADY_SCHEDULED" } } });
  });

  it("DEV-020 AC-5: PATCH переносить і вимагає delayMinutes; DELETE скасовує; помилки проходять як є", async () => {
    expect(await call(PATCH, "PATCH", { delayMinutes: 10 })).toMatchObject({ status: 200, body: { data: { status: "scheduled", fireAt: new Date(600_000).toISOString() } } });
    expect((await call(PATCH, "PATCH", {})).status).toBe(400);
    expect(await call(DELETE, "DELETE")).toMatchObject({ status: 200, body: { data: { status: "cancelled" } } });
    gateway.cancel.mockRejectedValueOnce(new NotFoundError("Запланованого апдейту немає"));
    expect((await call(DELETE, "DELETE")).status).toBe(404);
  });

  it("DEV-020 AC-5: GET віддає чернетку завершеного запуску, але не чужу", async () => {
    const run = await db.runs.createRun({ kind: "status-update", mode: "demo", taskId: "t9" });
    const draft = { tone: "team", text: "*Задача*: чернетка відкладеного апдейту", mentions: { subtaskIds: [], noteIds: [] }, thin: false };
    await db.runs.finishRun(run.id, { status: "result", result: draft });
    gateway.read.mockResolvedValue({ status: "completed", result: { runId: run.id, status: "result" } });
    expect(await call(GET, "GET")).toMatchObject({ status: 200, body: { data: { status: "completed", runId: run.id, draft } } });
    expect(await call(GET, "GET", undefined, "t1")).toMatchObject({ body: { data: { status: "failed", draft: null } } });
  });

  it("DEV-020 AC-6: без TEMPORAL_ADDRESS усі методи → 503, health повідомляє temporal: false", async () => {
    vi.mocked(temporal.getScheduleGateway).mockRestore();
    vi.spyOn(config, "getServerEnv").mockReturnValue(baseEnv);
    for (const [handler, method, body] of [[GET, "GET"], [POST, "POST", { tone: "team" }], [PATCH, "PATCH", { delayMinutes: 1 }], [DELETE, "DELETE"]] as const) {
      expect(await call(handler, method, body)).toMatchObject({ status: 503, body: { error: { code: "TEMPORAL_DISABLED" } } });
    }
    expect(await health().json()).toMatchObject({ temporal: false });
    vi.mocked(config.getServerEnv).mockReturnValue({ ...baseEnv, TEMPORAL_ADDRESS: "localhost:7233" });
    expect(await health().json()).toMatchObject({ temporal: true });
  });
});
