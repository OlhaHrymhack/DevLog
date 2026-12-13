import type { ReactNode } from "react";
import type { StatusUpdate, StatusUpdateRequestedTone } from "@/entities/agentRun";

export type ScheduleStatusUpdateProps = {
  taskId: string;
  tone: StatusUpdateRequestedTone;
  serious: boolean;
  /** Прев'ю готової чернетки складає widget: feature не імпортує сусідні features. */
  renderDraft: (draft: StatusUpdate, fallback: boolean) => ReactNode;
};
