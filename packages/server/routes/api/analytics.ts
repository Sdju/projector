import {
  dayUsageAnalytics,
  isDayKey,
  usageAnalytics,
} from "../../modules/usage-analytics/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";
import { HttpError } from "../../modules/http/index.ts";

const MAX_DAYS = 365;

/** Days of the range, clamped to something the store and the charts can serve. */
function daysOf(value: string | null): number {
  const days = Number(value);
  if (!Number.isFinite(days)) return 30;
  return Math.min(MAX_DAYS, Math.max(1, Math.round(days)));
}

export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/analytics",
    handler: ({ url }) => usageAnalytics(daysOf(url.searchParams.get("days"))),
  }),
  defineRoute({
    method: "GET",
    path: "/api/analytics/day",
    handler: ({ url }) => {
      const day = url.searchParams.get("day") ?? "";
      if (!isDayKey(day))
        throw new HttpError(400, "День должен быть реальной датой в формате YYYY-MM-DD");
      return dayUsageAnalytics(day);
    },
  }),
];
