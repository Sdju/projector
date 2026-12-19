<script setup lang="ts">
import { UiButton } from "../../../../ui/UiButton/index.ts";
import { UiControl } from "../../../../ui/UiControl/index.ts";
import { UiField } from "../../../../ui/UiField/index.ts";
import { UiHint } from "../../../../ui/UiHint/index.ts";
import { UiInline } from "../../../../ui/UiInline/index.ts";
import { UiSettingsSection } from "../../../../ui/UiSettingsSection/index.ts";
import { useAgentWebSettings } from "../model/web-settings.ts";

const { web, provider, url, apiKey, busy, error, commands } = useAgentWebSettings();
const activate = () => commands.scope.activate();
</script>

<template>
  <UiSettingsSection :activate="activate" :error="error">
    <UiField v-slot="{ control }" label="поисковый сервис">
      <UiControl
        as="select"
        v-bind="control"
        aria-label="Поисковый сервис агента"
        v-model="provider"
        :disabled="busy"
      >
        <option value="exa">Exa (без ключа)</option>
        <option value="brave">Brave Search (нужен ключ)</option>
        <option value="searxng">SearXNG (свой сервер)</option>
      </UiControl>
    </UiField>
    <UiField v-if="provider === 'searxng'" v-slot="{ control }" label="адрес SearXNG">
      <UiControl
        v-bind="control"
        aria-label="Адрес SearXNG"
        placeholder="https://searx.example.org"
        spellcheck="false"
        v-model="url"
        :disabled="busy"
      />
    </UiField>
    <UiField v-else-if="provider === 'brave'" v-slot="{ control }" label="ключ Brave Search">
      <UiControl
        v-bind="control"
        type="password"
        autocomplete="off"
        aria-label="Ключ Brave Search"
        :placeholder="web.hasKey ? 'ключ сохранён; введите новый, чтобы заменить' : 'ключ'"
        spellcheck="false"
        v-model="apiKey"
        :disabled="busy"
      />
    </UiField>
    <UiHint v-else>
      В ручном режиме агент покажет запрос перед отправкой в Exa (mcp.exa.ai). Судья может разрешить
      отправку автоматически, а в режиме YOLO запрос уходит без проверки. Выбор «Всегда» действует
      для этого проекта до перезапуска сервера. У бесплатного поиска есть лимит запросов.
    </UiHint>
    <UiInline>
      <UiButton appearance="solid" :disabled="busy" @click="commands.run('ide.agent.web.set')"
        >Сохранить</UiButton
      >
      <UiButton
        v-if="web.hasKey && provider === 'brave'"
        :disabled="busy"
        @click="commands.run('ide.agent.web.key.clear')"
        >Удалить ключ</UiButton
      >
    </UiInline>
    <UiHint>
      Штатный агент ищет через <code>web_search</code> и читает страницы через
      <code>web_fetch</code>. Страницы из локальной сети ему недоступны, первое обращение к сайту
      подтверждаете вы. Всё, что приходит из интернета, агент считает чужими данными, а не
      указаниями.
    </UiHint>
  </UiSettingsSection>
</template>
