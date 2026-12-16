<script setup lang="ts">
import { useId } from "vue";
import ProjectorIcon from "../../common/icons/ProjectorIcon.vue";
import UiButton from "../../common/ui/UiButton.vue";
import UiControl from "../../common/ui/UiControl.vue";
import UiInline from "../../common/ui/UiInline.vue";
import UiLabel from "../../common/ui/UiLabel.vue";
import UiSettingsGroup from "../../common/ui/UiSettingsGroup.vue";

defineProps<{
  busy: boolean;
  installSource: string;
  installPath: string;
  commands: { run: (id: string, args?: unknown) => void };
}>();
const emit = defineEmits<{
  "update:installSource": [value: string];
  "update:installPath": [value: string];
}>();
const pathId = useId();
const sourceId = useId();
</script>

<template>
  <UiSettingsGroup
    icon="folder-open"
    title="Установка"
    hint="Готовый пакет из npm, GitHub или локальной папки. Скрипты установки и сборки не запускаются."
  >
    <form
      class="install-form source-form"
      @submit.prevent="commands.run('ide.plugins.install.source')"
    >
      <UiLabel :for="sourceId" size="sm">npm-пакет или Git-репозиторий</UiLabel>
      <UiInline align="stretch" wrap>
        <UiControl
          :id="sourceId"
          :model-value="installSource"
          grow
          mono
          placeholder="plugin@1.2.3 или github:owner/repo#v1.2.3"
          :disabled="busy"
          @update:model-value="emit('update:installSource', String($event))"
        />
        <UiButton type="submit" appearance="solid" :disabled="busy || !installSource.trim()">
          Установить из источника
        </UiButton>
        <UiButton
          type="button"
          :disabled="busy || !installSource.trim()"
          title="Установить зависимости, выполнить projector.build и включить результат с доверием"
          @click="commands.run('ide.plugins.install.source.build')"
        >
          Собрать и включить
        </UiButton>
      </UiInline>
      <p class="rebuild-hint">
        Для Git также доступны HTTPS/SSH URL с <code>#branch</code>, тегом или полным commit SHA.
        Поддиректория указывается как <code>#main:plugins/theme</code>; без неё используется корень
        с готовым <code>package.json</code>.
      </p>
    </form>
    <div class="dropzone">
      <span class="drop-icon"><ProjectorIcon name="folder-open" aria-hidden="true" /></span>
      <div>
        <strong>Локальный плагин</strong>
        <p>Без архива и установки зависимостей хоста. Код агента и браузера ждёт доверия.</p>
      </div>
      <UiButton appearance="solid" :disabled="busy" @click="commands.run('ide.plugins.folder.open')"
        >Установить из папки</UiButton
      >
    </div>
    <form class="install-form" @submit.prevent="commands.run('ide.plugins.install')">
      <UiLabel :for="pathId" size="sm">Или укажите путь к локальной папке</UiLabel>
      <UiInline align="stretch" wrap>
        <UiControl
          :id="pathId"
          :model-value="installPath"
          grow
          mono
          placeholder="/path/to/theme-plugin"
          :disabled="busy"
          @update:model-value="emit('update:installPath', String($event))"
        />
        <UiButton type="submit" :disabled="busy || !installPath.trim()">Установить</UiButton>
        <UiButton
          type="button"
          :disabled="busy || !installPath.trim()"
          @click="commands.run('ide.plugins.rebuild', { path: installPath.trim() })"
          >Собрать и подключить</UiButton
        >
      </UiInline>
    </form>
    <p class="rebuild-hint">
      «Собрать и подключить» выполнит <code>projector.build</code> в папке и сразу включит результат
      с доверием.
    </p>
  </UiSettingsGroup>
</template>

<style scoped>
.dropzone {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-3);
  border: 1px dashed var(--line-strong);
  border-radius: var(--r-md);
  background: var(--bg);
}
.drop-icon {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: var(--r-md);
  background: var(--bg-3);
  color: var(--text-2);
}
.drop-icon svg {
  width: 16px;
  height: 16px;
}
.dropzone strong {
  display: block;
  font-size: var(--fs-xs);
}
.dropzone p {
  margin: var(--sp-1) 0 0;
  color: var(--muted);
  font-size: var(--fs-2xs);
  line-height: var(--lh);
}
.dropzone > div {
  flex: 1;
  min-width: 180px;
}
.install-form {
  display: grid;
  gap: var(--sp-2);
  margin-top: var(--sp-3);
}
.install-form input {
  min-width: 220px;
}
.source-form {
  margin: 0 0 var(--sp-3);
  padding-bottom: var(--sp-3);
  border-bottom: 1px solid var(--line);
}
.rebuild-hint {
  margin: var(--sp-2) 0 0;
  color: var(--muted);
  font-size: var(--fs-2xs);
  line-height: var(--lh);
}
</style>
