<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiSpinner from "../../../common/ui/UiSpinner.vue";
import type { PageError, StageOverlay } from "../model/browser-types.ts";

defineProps<{
  stageOverlay: StageOverlay;
  current: string;
  proxyConnectingLabel: string;
  pageLoadingLabel: string;
  proxyError: string;
  pageError: PageError | null;
  slowLoading: boolean;
  viaProxy: boolean;
  remote: boolean;
  standalone?: boolean;
  devUrl: string;
}>();
const emit = defineEmits<{
  reload: [];
  connectProxy: [];
  openDirect: [];
  openExternal: [];
  goDev: [];
}>();
</script>

<template>
  <div v-if="stageOverlay === 'proxy-connecting'" class="overlay" role="status" aria-live="polite">
    <div class="status-card">
      <UiSpinner class="status-icon" />
      <p class="status-title">{{ proxyConnectingLabel }}</p>
      <p class="status-url">{{ current }}</p>
    </div>
  </div>

  <div v-else-if="stageOverlay === 'page-loading'" class="overlay" role="status" aria-live="polite">
    <div class="status-card">
      <UiSpinner class="status-icon" />
      <p class="status-title">{{ pageLoadingLabel }}</p>
      <p class="status-url">{{ current }}</p>
      <template v-if="slowLoading">
        <p class="status-detail">Сайт отвечает долго — можно подождать или повторить запрос.</p>
        <div class="status-actions">
          <UiButton size="sm" type="button" @click="emit('reload')">
            <ProjectorIcon name="refresh-cw" aria-hidden="true" /> Повторить
          </UiButton>
          <UiButton v-if="viaProxy && !remote" size="sm" type="button" @click="emit('openDirect')">
            Открыть напрямую
          </UiButton>
          <UiButton v-if="!standalone" size="sm" type="button" @click="emit('openExternal')">
            <ProjectorIcon name="external-link" aria-hidden="true" /> В новой вкладке
          </UiButton>
        </div>
      </template>
    </div>
  </div>

  <div v-else-if="stageOverlay === 'proxy-error'" class="overlay" role="alert">
    <div class="status-card is-error">
      <ProjectorIcon name="circle-alert" class="status-icon danger" aria-hidden="true" />
      <p class="status-title">Не удалось настроить прокси</p>
      <p class="status-detail">{{ proxyError }}</p>
      <p class="status-url">{{ current }}</p>
      <div class="status-actions">
        <UiButton size="sm" type="button" @click="emit('connectProxy')">
          <ProjectorIcon name="refresh-cw" aria-hidden="true" /> Повторить
        </UiButton>
        <UiButton v-if="!remote" size="sm" type="button" @click="emit('openDirect')">
          Открыть напрямую
        </UiButton>
        <UiButton v-if="!standalone" size="sm" type="button" @click="emit('openExternal')">
          <ProjectorIcon name="external-link" aria-hidden="true" /> В новой вкладке
        </UiButton>
      </div>
    </div>
  </div>

  <div v-else-if="stageOverlay === 'proxy-unsupported'" class="overlay" role="alert">
    <div class="status-card is-error">
      <ProjectorIcon name="circle-alert" class="status-icon danger" aria-hidden="true" />
      <p class="status-title">Этот адрес не поддерживается прокси</p>
      <p class="status-detail">
        Прокси поддерживает обычные HTTP/HTTPS-адреса без IPv6-литералов и слишком длинных имён
        хостов.
      </p>
      <p class="status-url">{{ current }}</p>
      <div class="status-actions">
        <UiButton v-if="!remote" size="sm" type="button" @click="emit('openDirect')">
          Открыть напрямую
        </UiButton>
        <UiButton v-if="!standalone" size="sm" type="button" @click="emit('openExternal')">
          <ProjectorIcon name="external-link" aria-hidden="true" /> В новой вкладке
        </UiButton>
      </div>
    </div>
  </div>

  <div v-else-if="stageOverlay === 'page-error' && pageError" class="overlay" role="alert">
    <div class="status-card is-error">
      <ProjectorIcon name="circle-alert" class="status-icon danger" aria-hidden="true" />
      <p v-if="pageError.status" class="status-code">HTTP {{ pageError.status }}</p>
      <p class="status-title">Не удалось загрузить страницу</p>
      <p class="status-detail">{{ pageError.message }}</p>
      <p class="status-url">{{ pageError.url || current }}</p>
      <div class="status-actions">
        <UiButton size="sm" type="button" @click="emit('reload')">
          <ProjectorIcon name="refresh-cw" aria-hidden="true" /> Повторить
        </UiButton>
        <UiButton v-if="viaProxy && !remote" size="sm" type="button" @click="emit('openDirect')">
          Открыть напрямую
        </UiButton>
        <UiButton v-if="!standalone" size="sm" type="button" @click="emit('openExternal')">
          <ProjectorIcon name="external-link" aria-hidden="true" /> В новой вкладке
        </UiButton>
      </div>
    </div>
  </div>

  <div v-else-if="!current" class="start">
    <p>Введите адрес сайта или dev-сервера проекта.</p>
    <UiButton v-if="devUrl" size="sm" @click="emit('goDev')">
      <ProjectorIcon name="server" aria-hidden="true" /> {{ devUrl }}
    </UiButton>
  </div>
</template>

<style scoped>
.overlay {
  position: absolute;
  inset: 0;
  z-index: 1;
  background: var(--bg-3);
  display: grid;
  place-items: center;
  padding: var(--sp-4);
}
.status-card {
  max-width: 460px;
  width: 100%;
  display: grid;
  gap: var(--sp-2);
  justify-items: center;
  text-align: center;
  color: var(--text);
}
.status-icon {
  width: 22px;
  height: 22px;
  color: var(--muted);
}
.status-icon.danger {
  color: var(--err);
}
.status-code {
  margin: 0;
  font-family: var(--mono);
  font-size: var(--fs-2xs);
  color: var(--muted);
}
.status-title {
  margin: 0;
  font-size: var(--fs-sm);
  font-weight: 600;
}
.status-detail {
  margin: 0;
  font-size: var(--fs-xs);
  color: var(--muted);
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.status-url {
  margin: 0;
  font-family: var(--mono);
  font-size: var(--fs-2xs);
  color: var(--muted);
  overflow-wrap: anywhere;
}
.status-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--sp-2);
  margin-top: var(--sp-2);
}
.start {
  margin: auto;
  display: grid;
  gap: var(--sp-3);
  justify-items: center;
  color: var(--muted);
}
</style>
