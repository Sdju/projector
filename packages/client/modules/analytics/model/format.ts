const numbers = new Intl.NumberFormat("ru");

/** Human token figures: 1 240, 12,4 тыс., 2,1 млн, 1,3 млрд. */
export function formatTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value < 1000) return numbers.format(Math.round(value));
  if (value < 1_000_000) return `${trim(value / 1000)} тыс.`;
  if (value < 1_000_000_000) return `${trim(value / 1_000_000)} млн`;
  return `${trim(value / 1_000_000_000)} млрд`;
}

function trim(value: number): string {
  const rounded = value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return numbers.format(rounded);
}

/** Cost is in the currency of the model's own tariff; only the figure is meaningful here. */
export function formatCost(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  return new Intl.NumberFormat("ru", {
    maximumFractionDigits: value < 1 ? 4 : 2,
  }).format(value);
}

/** A provider balance with its currency: `5,20 $`, `110,00 CN¥`, or `0,24 XYZ` when unknown. */
export function formatMoney(value: number, currency: string): string {
  if (!Number.isFinite(value)) return "—";
  try {
    return new Intl.NumberFormat("ru", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${new Intl.NumberFormat("ru", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value)} ${currency}`;
  }
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${Math.round(value)}%`;
}

/** `YYYY-MM-DD` as `дд.мм`, without a Date and its timezone shifts. */
export function formatDay(day: string): string {
  const [, month, date] = day.split("-");
  return month && date ? `${date}.${month}` : day;
}

const MONTHS = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
] as const;

const MONTHS_SHORT = [
  "янв",
  "фев",
  "мар",
  "апр",
  "май",
  "июн",
  "июл",
  "авг",
  "сен",
  "окт",
  "ноя",
  "дек",
] as const;

const WEEKDAYS = [
  "воскресенье",
  "понедельник",
  "вторник",
  "среда",
  "четверг",
  "пятница",
  "суббота",
] as const;

/** Local `YYYY-MM-DD` of a moment, the key the analytics API uses. */
export function formatDayKey(date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** `2026-11-09` as `9 ноября 2026`. */
export function formatDayLong(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  if (!year || !month || !date) return day;
  return `${date} ${MONTHS[month - 1] ?? ""} ${year}`.trim();
}

/** `2026-11-09` as `ноя`, for the month row above the heatmap. */
export function formatMonthShort(day: string): string {
  const [, month] = day.split("-").map(Number);
  return month ? (MONTHS_SHORT[month - 1] ?? "") : "";
}

/** Local weekday name of `YYYY-MM-DD`, without parsing it as UTC. */
export function formatDayWeekday(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  if (!year || !month || !date) return "";
  return WEEKDAYS[new Date(year, month - 1, date).getDay()] ?? "";
}

/** Steps a local `YYYY-MM-DD` by whole days; a calendar step survives DST changes. */
export function shiftDayKey(day: string, offset: number): string {
  const [year, month, date] = day.split("-").map(Number);
  if (!year || !month || !date) return day;
  return formatDayKey(new Date(year, month - 1, date + offset));
}

/** A timestamp as the local `дд.мм` label of a chart point. */
export function formatDayAt(at: number): string {
  const date = new Date(at);
  return `${String(date.getDate()).padStart(2, "0")}.${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** A timestamp as `чч:мм`, for balance points that all happen within a day or two. */
export function formatTimeAt(at: number): string {
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function formatRange(days: number): string {
  const last = days % 10;
  const lastTwo = days % 100;
  const word =
    lastTwo >= 11 && lastTwo <= 14
      ? "дней"
      : last === 1
        ? "день"
        : last >= 2 && last <= 4
          ? "дня"
          : "дней";
  return `${days} ${word}`;
}

/** Window names the adapters use, in the words the status bar already shows. */
export function windowLabel(window: string): string {
  switch (window) {
    case "rolling":
      return "5 часов";
    case "weekly":
      return "Неделя";
    case "monthly":
      return "Месяц";
    case "total":
      return "Всего";
    case "auto":
      return "Модели Grok · месяц";
    case "api":
      return "Другие модели · месяц";
    case "geminiRolling":
      return "Gemini · 5 часов";
    case "geminiWeekly":
      return "Gemini · неделя";
    case "thirdPartyRolling":
      return "Claude и GPT · 5 часов";
    case "thirdPartyWeekly":
      return "Claude и GPT · неделя";
    default:
      return window;
  }
}
