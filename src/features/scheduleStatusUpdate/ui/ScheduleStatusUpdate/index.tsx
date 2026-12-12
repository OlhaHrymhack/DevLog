"use client";

import { Clock } from "lucide-react";
import { useState } from "react";
import { SCHEDULE_DELAY_MINUTES } from "@/entities/agentRun";
import { Button } from "@/shared/ui/Button";
import { useScheduledStatusUpdate } from "../../model/useScheduledStatusUpdate";
import { delayStyles, errorStyles, rowStyles, sectionStyles, textStyles, titleStyles } from "./styles";
import type { ScheduleStatusUpdateProps } from "./types";

const DELAY_OPTIONS = [1, SCHEDULE_DELAY_MINUTES.default, 15, 60] as const;
const TIME_FORMAT = new Intl.DateTimeFormat("uk-UA", { hour: "2-digit", minute: "2-digit" });

/** Відкладений статус-апдейт: затримка, перенос, скасування і чернетка після спрацювання. */
export const ScheduleStatusUpdate = ({ taskId, tone, serious, renderDraft }: ScheduleStatusUpdateProps) => {
  const { data, error, busy, retry, schedule, reschedule, cancel } = useScheduledStatusUpdate(taskId);
  const [delay, setDelay] = useState<number>(SCHEDULE_DELAY_MINUTES.default);
  const status = data?.status;

  const delays = (
    <div role="group" aria-label="Затримка" className={rowStyles}>
      {DELAY_OPTIONS.map((minutes) => (
        <button key={minutes} type="button" aria-pressed={delay === minutes} className={delayStyles({ active: delay === minutes })}
          onClick={() => setDelay(minutes)}
        >
          {minutes} хв
        </button>
      ))}
    </div>
  );

  return (
    <div role="group" aria-label="Відкладений апдейт" className={sectionStyles}>
      <p className={titleStyles}>Відкладений апдейт</p>
      {status === "running" ? <p className={textStyles} role="status">Агент пише чернетку…</p> : null}
      {status === "scheduled" && data?.fireAt ? (
        <>
          <p className={textStyles} role="status">Апдейт спрацює о {TIME_FORMAT.format(new Date(data.fireAt))}</p>
          {delays}
          <div className={rowStyles}>
            <Button disabled={busy} onClick={() => reschedule(delay)}>Перенести</Button>
            <Button variant="ghost" disabled={busy} onClick={cancel}>Скасувати</Button>
          </div>
        </>
      ) : null}
      {status === "completed" && data?.draft ? renderDraft(data.draft, data.fallback) : null}
      {status === "cancelled" ? <p className={textStyles} role="status">Запланований апдейт скасовано.</p> : null}
      {status === "failed" ? <p className={errorStyles} role="alert">Апдейт не вдався: {data?.error}</p> : null}
      {status && status !== "scheduled" && status !== "running" ? (
        <>
          {delays}
          <Button variant="ai" disabled={busy} onClick={() => schedule({ tone, serious, delayMinutes: delay })}>
            <Clock aria-hidden="true" className="size-4" />
            Запланувати апдейт
          </Button>
        </>
      ) : null}
      {error ? <p className={errorStyles} role="alert">{error.message}</p> : null}
      {retry ? <Button variant="ghost" size="sm" className="self-start" onClick={retry}>Оновити стан</Button> : null}
    </div>
  );
};
