<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiSpinner from "../../../common/ui/UiSpinner.vue";
import UiToolbar from "../../../common/ui/UiToolbar.vue";
import type { ProxyMode } from "../model/browser-types.ts";

defineProps<{
  canBack: boolean;
  canForward: boolean;
  current: string;
  isBusy: boolean;
  devUrl: string;
  standalone?: boolean;
  openExternalTitle: string;
}>();
const emit = defineEmits<{
  step: [delta: number];
  reload: [];
  go: [url: string];
  openExternal: [];
}>();
const address = defineModel<string>("address", { required: true });
const proxy = defineModel<ProxyMode>("proxy", { required: true });
</script>

<template>
  <UiToolbar as="form" class="bar" @submit.prevent="emit('go', address)">
    <UiButton
      shape="icon"
      size="sm"
      type="button"
      aria-label="Назад"
      title="Назад"
      :disabled="!canBack"
      @click="emit('step', -1)"
    >
      <ProjectorIcon name="arrow-left" aria-hidden="true" />
    </UiButton>
    <UiButton
      shape="icon"
      size="sm"
      type="button"
      aria-label="Вперёд"
      title="Вперёд"
      :disabled="!canForward"
      @click="emit('step', 1)"
    >
      <ProjectorIcon name="arrow-right" aria-hidden="true" />
    </UiButton>
    <UiButton
      shape="icon"
      size="sm"
      type="button"
      :aria-label="isBusy ? 'Идёт загрузка, повторить' : 'Перезагрузить страницу'"
      :title="isBusy ? 'Повторить загрузку' : 'Перезагрузить страницу'"
      :disabled="!current"
      @click="emit('reload')"
    >
      <UiSpinner v-if="isBusy" />
      <ProjectorIcon v-else name="refresh-cw" aria-hidden="true" />
    </UiButton>
    <UiControl
      v-model="address"
      class="address"
      type="text"
      spellcheck="false"
      autocomplete="off"
      aria-label="Адрес страницы"
      placeholder="Адрес, localhost:3000 или поисковый запрос"
      @focus="($event.target as HTMLInputElement).select()"
    />
    <UiButton
      v-if="devUrl"
      size="sm"
      type="button"
      title="Открыть dev-сервер проекта"
      @click="emit('go', devUrl)"
    >
      <ProjectorIcon name="server" aria-hidden="true" /> Dev-сервер
    </UiButton>
    <UiControl
      as="select"
      v-model="proxy"
      aria-label="Режим загрузки"
      title="Как загружать страницу"
    >
      <option value="auto">Авто</option>
      <option value="on">Через прокси</option>
      <option value="off">Напрямую</option>
    </UiControl>
    <UiButton
      v-if="!standalone"
      shape="icon"
      size="sm"
      type="button"
      :aria-label="openExternalTitle"
      :title="openExternalTitle"
      :disabled="!current"
      @click="emit('openExternal')"
    >
      <ProjectorIcon name="external-link" aria-hidden="true" />
    </UiButton>
  </UiToolbar>
</template>

<style scoped>
.address {
  flex: 1;
  min-width: 0;
  font-family: var(--mono);
  font-size: var(--fs-xs);
}
.bar select {
  width: auto;
  font-size: var(--fs-xs);
}
</style>
