import type { ReactNode } from "react";
import type { AgentRunState } from "../../model/agentRunState";

export type AgentRunPanelProps = {
  title: string;
  icon: ReactNode;
  /** Назва агента для тега, напр. «Агент A». */
  tagLabel: string;
  run: AgentRunState;
  onStop: () => void;
  /** Режим AI до першої події `run` (з /api/health); далі — режим із події. */
  demo?: boolean;
  collapsible?: boolean;
  summary?: string;
  /** Власний заголовок і текст fallback-alert (за замовчуванням — загальні). */
  fallbackTitle?: string;
  fallbackMessage?: string;
  /** Вміст у стані `idle` (кнопка запуску). */
  idle?: ReactNode;
  /** Вміст після завершення: результат, дії «Застосувати» / «Відхилити». */
  children?: ReactNode;
  /** Вміст, видимий у будь-якому стані запуску. */
  footer?: ReactNode;
};
