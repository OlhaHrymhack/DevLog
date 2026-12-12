import { z } from "zod";
import { fetchJson } from "@/shared/api/http";
import { ScheduledStatusUpdateSchema, type ScheduleStatusUpdateInput } from "../model/scheduledStatusUpdate";

const ResponseSchema = z.object({ data: ScheduledStatusUpdateSchema });

export const statusUpdateSchedulePath = (taskId: string) => `/api/tasks/${encodeURIComponent(taskId)}/status-update/schedule`;

const request = async (taskId: string, init: RequestInit) =>
  (await fetchJson(statusUpdateSchedulePath(taskId), ResponseSchema, init)).data;

const jsonBody = (method: "POST" | "PATCH", body: unknown): RequestInit =>
  ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const fetchScheduledStatusUpdate = (taskId: string, signal?: AbortSignal) => request(taskId, { signal });
export const scheduleStatusUpdate = (taskId: string, input: ScheduleStatusUpdateInput) => request(taskId, jsonBody("POST", input));
export const rescheduleStatusUpdate = (taskId: string, delayMinutes: number) => request(taskId, jsonBody("PATCH", { delayMinutes }));
export const cancelScheduledStatusUpdate = (taskId: string) => request(taskId, { method: "DELETE" });
