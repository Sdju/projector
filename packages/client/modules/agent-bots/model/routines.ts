import type { BotRoutine, RoutineSchedule } from "@ai-projector/core/modules/agent-bot/index.ts";

export const ROUTINE_DAYS = [
  { value: 1, label: "Пн" },
  { value: 2, label: "Вт" },
  { value: 3, label: "Ср" },
  { value: 4, label: "Чт" },
  { value: 5, label: "Пт" },
  { value: 6, label: "Сб" },
  { value: 0, label: "Вс" },
];

export interface RoutineForm {
  name: string;
  prompt: string;
  type: RoutineSchedule["type"];
  minutes: number;
  timeOfDay: string;
  weekdays: number[];
  onceAt: string;
}

export function localInput(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function resetRoutineForm(form: RoutineForm): void {
  form.name = "";
  form.prompt = "";
  form.type = "interval";
  form.minutes = 60;
  form.timeOfDay = "09:00";
  form.weekdays = [1, 2, 3, 4, 5, 6, 0];
  form.onceAt = localInput(Date.now() + 60 * 60 * 1000);
}

export function fillRoutineForm(form: RoutineForm, routine: BotRoutine): void {
  form.name = routine.name;
  form.prompt = routine.prompt;
  form.type = routine.schedule.type;
  if (routine.schedule.type === "interval") form.minutes = routine.schedule.everyMs / 60_000;
  if (routine.schedule.type === "fixed_time") {
    form.timeOfDay = routine.schedule.timeOfDay;
    form.weekdays = routine.schedule.weekdays?.length
      ? [...routine.schedule.weekdays]
      : [1, 2, 3, 4, 5, 6, 0];
  }
  if (routine.schedule.type === "once") form.onceAt = localInput(routine.schedule.runAt);
}

export function scheduleFromForm(form: RoutineForm): RoutineSchedule | undefined {
  if (form.type === "interval") {
    const minutes = Number(form.minutes);
    if (!Number.isFinite(minutes) || minutes < 1) return undefined;
    return { type: "interval", everyMs: Math.round(minutes * 60_000) };
  }
  if (form.type === "fixed_time") {
    if (!form.timeOfDay) return undefined;
    const all = form.weekdays.length === 7 || !form.weekdays.length;
    return {
      type: "fixed_time",
      timeOfDay: form.timeOfDay,
      ...(all ? {} : { weekdays: [...form.weekdays].sort((a, b) => a - b) }),
    };
  }
  const runAt = new Date(form.onceAt).getTime();
  if (!Number.isFinite(runAt)) return undefined;
  return { type: "once", runAt };
}

export function routineScheduleLabel(schedule: RoutineSchedule): string {
  if (schedule.type === "interval") {
    const minutes = schedule.everyMs / 60_000;
    if (minutes % 60 === 0) return `каждые ${minutes / 60} ч`;
    return `каждые ${minutes} мин`;
  }
  if (schedule.type === "once") return `однократно ${formatRoutineDate(schedule.runAt)}`;
  const days = schedule.weekdays?.length
    ? schedule.weekdays
        .map((day) => ROUTINE_DAYS.find((item) => item.value === day)?.label ?? "")
        .join(", ")
    : "ежедневно";
  return `${days} в ${schedule.timeOfDay}`;
}

export function routineStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    never: "не запускалось",
    pending: "ожидает",
    queued: "в очереди",
    running: "выполняется",
    succeeded: "успешно",
    failed: "ошибка",
    missed: "пропущено",
    interrupted: "прервано",
    skipped: "пропущено",
    canceled: "отменено",
  };
  return labels[status] ?? status;
}

export function formatRoutineDate(ms: number | null | undefined): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
