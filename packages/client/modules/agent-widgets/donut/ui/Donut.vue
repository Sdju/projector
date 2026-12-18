<script setup lang="ts">
import { UiDonut } from "../../../ui/UiDonut/index.ts";

defineProps<{ items: { label: string; value: number }[]; center?: string }>();
</script>

<template>
  <UiDonut :items="items" :center="center" />
</template>
