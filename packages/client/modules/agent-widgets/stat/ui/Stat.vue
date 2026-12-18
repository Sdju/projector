<script setup lang="ts">
import { UiStat } from "../../../ui/UiStat/index.ts";

defineProps<{ label: string; value: string | number; delta?: number; hint?: string }>();
</script>

<template>
  <UiStat class="stat" :label="label" :value="value" :delta="delta" :hint="hint" size="lg" />
</template>
