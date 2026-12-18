<script setup lang="ts">
import { UiLineChart } from "../../../ui/UiLineChart/index.ts";

defineProps<{
  labels: string[];
  series: { name: string; data: number[] }[];
  height?: number;
}>();
</script>

<template>
  <UiLineChart :labels="labels" :series="series" :height="height" interactive />
</template>
