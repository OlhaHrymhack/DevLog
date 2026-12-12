"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  cancelScheduledStatusUpdate, fetchScheduledStatusUpdate, rescheduleStatusUpdate, scheduleStatusUpdate,
  type ScheduledStatusUpdate, type ScheduleStatusUpdateInput,
} from "@/entities/agentRun";

export const SCHEDULE_POLL_MS = 3000;

const isPending = (data: ScheduledStatusUpdate | undefined) => data?.status === "scheduled" || data?.status === "running";

/** Стан відкладеного апдейту: опитується лише поки апдейт чекає або пишеться. */
export const useScheduledStatusUpdate = (taskId: string) => {
  const client = useQueryClient();
  const queryKey = ["status-update-schedule", taskId];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchScheduledStatusUpdate(taskId, signal),
    refetchInterval: (current) => isPending(current.state.data) ? SCHEDULE_POLL_MS : false,
    retry: false,
  });
  const options = {
    onSuccess: (data: ScheduledStatusUpdate) => client.setQueryData(queryKey, data),
    // Відмова (409/404) означає, що стан на сервері вже інший.
    onError: () => void client.invalidateQueries({ queryKey }),
  };
  const schedule = useMutation({ mutationFn: (input: ScheduleStatusUpdateInput) => scheduleStatusUpdate(taskId, input), ...options });
  const reschedule = useMutation({ mutationFn: (delayMinutes: number) => rescheduleStatusUpdate(taskId, delayMinutes), ...options });
  const cancel = useMutation({ mutationFn: () => cancelScheduledStatusUpdate(taskId), ...options });

  const mutations = [schedule, reschedule, cancel];
  return {
    data: query.data,
    error: mutations.find((mutation) => mutation.error)?.error ?? query.error,
    busy: mutations.some((mutation) => mutation.isPending),
    /** Стан не прочитався і опитування не йде — потрібна ручна спроба. */
    retry: query.data === undefined && query.error ? () => void query.refetch() : null,
    schedule: (input: ScheduleStatusUpdateInput) => { mutations.forEach((mutation) => mutation.reset()); schedule.mutate(input); },
    reschedule: (delayMinutes: number) => { mutations.forEach((mutation) => mutation.reset()); reschedule.mutate(delayMinutes); },
    cancel: () => { mutations.forEach((mutation) => mutation.reset()); cancel.mutate(); },
  };
};
