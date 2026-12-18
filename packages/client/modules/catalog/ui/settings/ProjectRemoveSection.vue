<script setup lang="ts">
import { UiInline } from "../../../ui/UiInline/index.ts";
import { UiHint } from "../../../ui/UiHint/index.ts";
import { UiButton } from "../../../ui/UiButton/index.ts";
import { useProjectSettingsForm } from "../../model/project-settings-form.ts";

const form = useProjectSettingsForm();
</script>

<template>
  <UiInline class="remove" justify="between" wrap :gap="3">
    <UiHint>Файлы останутся на диске. Терминалы и процессы проекта будут завершены.</UiHint>
    <UiButton tone="danger" :disabled="form.busy.value" @click="form.remove"
      >Убрать проект</UiButton
    >
  </UiInline>
</template>
