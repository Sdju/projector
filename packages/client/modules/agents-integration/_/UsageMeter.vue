<script setup lang="ts">
import type { UsagePaceTone } from "./usage-pace.ts";

// Adapters own window selection and commands; this component only renders the meter.
defineProps<{
  remaining: number | null;
  ariaLabel?: string;
  prefix?: string;
  valueText?: string;
  countdown?: string;
  ticks?: readonly number[];
  exhausted?: boolean;
  compact?: boolean;
  /** Forced in the router: the bar fill is a gradient instead of a flat tint. */
  forced?: boolean;
  tone?: UsagePaceTone | null;
}>();
</script>

<template>
  <span
    class="quota-bar"
    :class="[
      tone ? `tone-${tone}` : undefined,
      {
        unavailable: remaining === null && valueText === undefined,
        exhausted,
        compact,
        forced,
        'tooltip-bar': countdown !== undefined,
      },
    ]"
    :role="ariaLabel && remaining !== null ? 'meter' : undefined"
    :aria-valuemin="ariaLabel && remaining !== null ? 0 : undefined"
    :aria-valuemax="ariaLabel && remaining !== null ? 100 : undefined"
    :aria-valuenow="ariaLabel ? (remaining ?? undefined) : undefined"
    :aria-label="ariaLabel"
  >
    <span v-if="remaining !== null" class="quota-fill" :style="{ width: `${remaining}%` }" />
    <span
      v-for="position in ticks"
      :key="position"
      class="quota-tick"
      :style="{ left: `${position}%` }"
      aria-hidden="true"
    />
    <span class="quota-label">
      <span
        >{{ prefix ? `${prefix} · ` : ""
        }}{{ valueText ?? (remaining === null ? "—" : `${remaining}%`) }}</span
      >
      <span v-if="countdown !== undefined" class="quota-time">{{ countdown }}</span>
    </span>
  </span>
</template>

<style scoped>
.quota-bar {
  position: relative;
  min-width: 84px;
  height: 16px;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 3px;
  background: var(--bg-sunken);
}
.compact {
  min-width: 64px;
}
.quota-fill {
  position: absolute;
  inset: 0 auto 0 0;
  background: color-mix(in srgb, currentColor 22%, transparent);
}
.forced {
  background: linear-gradient(
    90deg,
    var(--bg-sunken),
    color-mix(in srgb, currentColor 22%, var(--bg-sunken)),
    var(--bg-sunken)
  );
  background-size: 220% 100%;
  animation: quota-force-sheen 12s ease-in-out infinite alternate;
}
.forced .quota-fill {
  background: linear-gradient(
    90deg,
    color-mix(in srgb, currentColor 14%, transparent),
    color-mix(in srgb, currentColor 42%, transparent),
    color-mix(in srgb, currentColor 14%, transparent)
  );
  background-size: 220% 100%;
  animation: quota-force-sheen 12s ease-in-out infinite alternate;
}
@keyframes quota-force-sheen {
  from {
    background-position: 0 0;
  }
  to {
    background-position: 100% 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .forced,
  .forced .quota-fill {
    animation: none;
    background-size: 100% 100%;
  }
}
.quota-label {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 100%;
  padding-inline: 6px;
  white-space: nowrap;
  color: inherit;
  font-size: 10px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.quota-time {
  opacity: 0.7;
}
.quota-tick {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: color-mix(in srgb, currentColor 25%, transparent);
  pointer-events: none;
}
.tooltip-bar {
  height: 18px;
}
.tooltip-bar .quota-label {
  justify-content: space-between;
}
.exhausted {
  border-color: var(--muted);
}
.unavailable .quota-label {
  color: var(--muted);
}
.tone-spare {
  color: var(--info);
  border-color: color-mix(in srgb, var(--info) 55%, var(--line));
}
.tone-normal {
  color: var(--muted);
}
.tone-hot {
  color: var(--warn);
  border-color: color-mix(in srgb, var(--warn) 55%, var(--line));
}
.tone-over {
  color: var(--err);
  border-color: color-mix(in srgb, var(--err) 55%, var(--line));
}
</style>
