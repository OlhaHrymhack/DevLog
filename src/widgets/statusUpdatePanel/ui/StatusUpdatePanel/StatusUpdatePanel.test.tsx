import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScheduledStatusUpdate } from "@/entities/agentRun";
import type { Task } from "@/entities/task";
import { StatusUpdatePanel } from ".";

const task: Task = {
  id: "t9", title: "Задача", description: "", status: "in-progress", priority: "medium", dueAt: null,
  focusRank: null, createdAt: "2026-12-12T08:00:00.000Z", updatedAt: "2026-12-12T08:00:00.000Z", subtasks: [], notes: [],
};

const FIRE_AT = "2026-12-12T10:05:00.000Z";
const view = (overrides: Partial<ScheduledStatusUpdate>): ScheduledStatusUpdate =>
  ({ status: "none", fireAt: null, runId: null, draft: null, fallback: false, error: null, ...overrides });
const time = new Intl.DateTimeFormat("uk-UA", { hour: "2-digit", minute: "2-digit" }).format(new Date(FIRE_AT));

/** Фейковий сервер: GET віддає поточний стан, мутації його змінюють. */
const serve = (initial: ScheduledStatusUpdate) => {
  let state = initial;
  const calls: { method: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method !== "GET") calls.push({ method, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
    if (method === "POST" || method === "PATCH") state = view({ status: "scheduled", fireAt: FIRE_AT });
    if (method === "DELETE") state = view({ status: "cancelled" });
    return Response.json({ data: state });
  }));
  return calls;
};

const open = (temporal = true) => render(
  <QueryClientProvider client={new QueryClient()}>
    <StatusUpdatePanel task={task} serious={false} temporal={temporal} />
  </QueryClientProvider>,
);

const button = (name: string) => screen.getByRole("button", { name });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("відкладений апдейт у панелі агента C", () => {
  it("DEV-020 AC-6: без Temporal секції немає і запитів теж", () => {
    serve(view({}));
    open(false);
    expect(screen.queryByRole("group", { name: "Відкладений апдейт" })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("DEV-020 AC-8: вибір затримки, «спрацює о», «Перенести» і «Скасувати»", async () => {
    const calls = serve(view({}));
    open();
    expect((await screen.findByRole("button", { name: "5 хв" })).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button("15 хв"));
    fireEvent.click(button("Запланувати апдейт"));
    expect(await screen.findByText(`Апдейт спрацює о ${time}`)).toBeTruthy();

    fireEvent.click(button("60 хв"));
    fireEvent.click(button("Перенести"));
    await waitFor(() => expect(calls).toHaveLength(2));
    await waitFor(() => expect(button("Скасувати").hasAttribute("disabled")).toBe(false));
    fireEvent.click(button("Скасувати"));
    expect(await screen.findByText("Запланований апдейт скасовано.")).toBeTruthy();
    expect(calls).toEqual([
      { method: "POST", body: { tone: "auto", serious: false, delayMinutes: 15 } },
      { method: "PATCH", body: { delayMinutes: 60 } },
      { method: "DELETE", body: undefined },
    ]);
  });

  it("DEV-020 AC-8: відкладений апдейт лишається доступним після звичайного запуску агента", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.startsWith("/api/agents/")
      ? Response.json({ error: { code: "AGENT_QUOTA_EXHAUSTED", message: "Ліміт вичерпано" } }, { status: 429 })
      : Response.json({ data: view({ status: "scheduled", fireAt: FIRE_AT }) })));
    open();
    fireEvent.click(button("Згенерувати апдейт"));
    expect(await screen.findByText("Ліміт вичерпано")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Скасувати" })).toBeTruthy();
    expect(button("Перенести")).toBeTruthy();
  });

  it("DEV-020 AC-8: якщо стан не прочитався, є «Оновити стан»", async () => {
    let failures = 1;
    vi.stubGlobal("fetch", vi.fn(async () => failures-- > 0
      ? Response.json({ error: { code: "TEMPORAL_UNAVAILABLE", message: "Worker не запущений" } }, { status: 503 })
      : Response.json({ data: view({}) })));
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Оновити стан" }));
    expect(await screen.findByRole("button", { name: "Запланувати апдейт" })).toBeTruthy();
  });

  it("DEV-020 AC-8: готова чернетка показується зі «Скопіювати»", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    serve(view({
      status: "completed", runId: "run-1",
      draft: { tone: "team", text: "Готова відкладена чернетка апдейту", mentions: { subtaskIds: [], noteIds: [] }, thin: false },
    }));
    open();
    expect(await screen.findByText("Готова відкладена чернетка апдейту")).toBeTruthy();
    fireEvent.click(button("Скопіювати"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Готова відкладена чернетка апдейту"));
  });
});
