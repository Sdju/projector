<script setup lang="ts">
import { ProjectorIcon } from "../../ui/icons/index.ts";
import { UiBadge } from "../../ui/UiBadge/index.ts";
import { UiButton } from "../../ui/UiButton/index.ts";
import { UiCard } from "../../ui/UiCard/index.ts";
import { UiControl } from "../../ui/UiControl/index.ts";
import { UiField } from "../../ui/UiField/index.ts";
import { UiHint } from "../../ui/UiHint/index.ts";
import { UiInline } from "../../ui/UiInline/index.ts";
import { computed } from "vue";
import { formatMediaPrice } from "@ai-projector/core/modules/media/index.ts";
import {
  COMMIT_MESSAGE_ROLE,
  MEDIA_ROLE_CONTEXT_LIMIT,
  ROLE_LIMITS,
  mediaModelSelection,
  type AgentRoleView,
} from "@ai-projector/core/modules/agent-role/index.ts";
import type { ListenerState } from "../api/roles.ts";
import type { RoleControlOption } from "../model/roles.ts";
import type { RoleMediaOption } from "../model/role-media.ts";
import { mediaModelOf } from "../model/role-media.ts";
import { SERVICE_ICONS } from "../model/service-role.ts";

const props = defineProps<{
  role: AgentRoleView;
  busy: boolean;
  provider: string;
  prompt: string;
  language: string;
  modelOptions: RoleControlOption[];
  mediaOptions: RoleMediaOption[];
  listener?: ListenerState | null;
  canReset: boolean;
}>();
const emit = defineEmits<{
  provider: [value: string];
  prompt: [value: string];
  language: [value: string];
  save: [];
  reset: [];
}>();

const languages: Record<string, string> = {
  ru: "Русский",
  en: "Английский",
  de: "Немецкий",
  es: "Испанский",
  fr: "Французский",
  it: "Итальянский",
  zh: "Китайский",
  ko: "Корейский",
  pt: "Португальский",
  uk: "Украинский",
  ja: "Японский",
};
const isCommitMessage = computed(() => props.role.id === COMMIT_MESSAGE_ROLE);
const icon = computed(() => SERVICE_ICONS[props.role.id] ?? "settings");

/** Media models in provider groups: the same model id may be offered by two providers. */
const mediaGroups = computed(() => {
  const groups = new Map<
    string,
    { id: string; providerName: string; options: { value: string; name: string }[] }
  >();
  for (const option of props.mediaOptions) {
    const group = groups.get(option.providerId) ?? {
      id: option.providerId,
      providerName: option.providerName,
      options: [],
    };
    group.options.push({ value: option.value, name: option.name });
    groups.set(option.providerId, group);
  }
  // A saved model may have disappeared from the catalog; keep it selectable with a warning.
  if (props.provider && !props.mediaOptions.some((option) => option.value === props.provider))
    return [
      ...groups.values(),
      {
        id: "saved",
        providerName: "Сохранённая модель",
        options: [{ value: props.provider, name: `${props.provider} — недоступна` }],
      },
    ];
  return [...groups.values()];
});

/** A saved model may have disappeared from the provider list; keep it visible with a warning. */
const modelChoices = computed(() => {
  const value = props.provider;
  const options = props.modelOptions;
  if (!value || options.some((option) => option.value === value)) return options;
  return [...options, { value, name: `${value} — недоступна` }];
});

/** The model the role would call now: its own choice, or Listener's automatic resolution. */
const activeModel = computed(() => {
  if (!props.role.media) return undefined;
  const chosen = mediaModelSelection(props.role.selection);
  if (chosen) return mediaModelOf(chosen.providerId, chosen.model);
  if (props.role.id === "listener" && props.listener?.providerId && props.listener.model)
    return mediaModelOf(props.listener.providerId, props.listener.model);
  return undefined;
});

/** One line about the model under the card: what it is and what it costs. */
const mediaSummary = computed(() => {
  const model = activeModel.value;
  if (!model) return "";
  const prices = (model.prices ?? []).map((price) => formatMediaPrice(price)).join(" · ");
  return [model.description, prices].filter(Boolean).join(" · ");
});
</script>

<template>
  <UiCard as="section" appearance="frame" class="role" :data-role-id="role.id">
    <header class="service-head">
      <span class="service-icon-lg" aria-hidden="true">
        <ProjectorIcon :name="icon" class="service-icon" />
      </span>
      <div class="service-copy">
        <div class="service-title-row">
          <h4>{{ role.name }}</h4>
          <UiBadge tone="neutral">служебная</UiBadge>
        </div>
        <p class="summary">{{ role.description }}</p>
      </div>
    </header>

    <UiField v-slot="{ control }" :label="role.media ? 'модель распознавания' : 'модель'">
      <UiControl
        as="select"
        v-bind="control"
        :value="provider"
        :disabled="busy"
        @change="emit('provider', ($event.target as HTMLSelectElement).value)"
      >
        <option value="">
          <template v-if="role.media">Автоматически — первая доступная</template>
          <template v-else-if="isCommitMessage">Первая у активного провайдера</template>
          <template v-else>Как в чате</template>
        </option>
        <template v-if="role.media">
          <optgroup v-for="group in mediaGroups" :key="group.id" :label="group.providerName">
            <option v-for="option in group.options" :key="option.value" :value="option.value">
              {{ option.name }}
            </option>
          </optgroup>
        </template>
        <template v-else>
          <option v-for="option in modelChoices" :key="option.value" :value="option.value">
            {{ option.name }}
          </option>
        </template>
      </UiControl>
    </UiField>

    <UiField v-if="role.id === 'listener'" v-slot="{ control }" label="язык диктовки">
      <UiControl
        as="select"
        v-bind="control"
        :value="language"
        :disabled="busy"
        @change="emit('language', ($event.target as HTMLSelectElement).value)"
      >
        <option value="">Определять автоматически</option>
        <option v-for="(name, code) in languages" :key="code" :value="code">{{ name }}</option>
        <option v-if="language && !languages[language]" :value="language">{{ language }}</option>
      </UiControl>
    </UiField>

    <UiField
      v-if="role.media || isCommitMessage"
      v-slot="{ control }"
      :label="role.media ? 'контекст' : 'промпт'"
    >
      <UiControl
        as="textarea"
        v-bind="control"
        :value="prompt"
        :rows="role.media ? 3 : 8"
        :maxlength="role.media ? MEDIA_ROLE_CONTEXT_LIMIT : ROLE_LIMITS.prompt"
        :disabled="busy"
        :placeholder="role.media ? 'Имена, термины, названия проектов' : undefined"
        @input="emit('prompt', ($event.target as HTMLTextAreaElement).value)"
      />
    </UiField>

    <UiHint v-if="isCommitMessage">
      Пустой промпт возвращает стандартные инструкции. История коммитов и diff передаются модели
      отдельно.
    </UiHint>

    <UiInline>
      <UiButton appearance="solid" size="sm" :busy="busy" :disabled="busy" @click="emit('save')"
        >Сохранить</UiButton
      >
      <UiButton appearance="outline" size="sm" :disabled="busy || !canReset" @click="emit('reset')">
        <template v-if="role.media">Автоматически</template>
        <template v-else-if="isCommitMessage">Сбросить модель и промпт</template>
        <template v-else>Как в чате</template>
      </UiButton>
    </UiInline>

    <UiHint v-if="!provider && !isCommitMessage">
      <template v-if="role.media">
        Модель берётся автоматически: первая доступная модель распознавания речи.
      </template>
      <template v-else>
        Модель берётся из чата, а если её там нет — у активного провайдера.
      </template>
    </UiHint>
    <UiHint v-if="role.media">
      <template v-if="!mediaOptions.length">
        Моделей распознавания нет: включите провайдера с адаптером речи.
      </template>
      <template v-else-if="listener?.model">
        Сейчас: {{ listener.providerName }} · {{ listener.model
        }}{{ listener.auto ? " (автоматически)" : "" }}. Контекст уходит провайдеру как подсказка и
        не заменяет инструкции.
      </template>
    </UiHint>
    <UiHint v-if="role.media && mediaSummary">{{ mediaSummary }}</UiHint>
  </UiCard>
</template>

<style scoped>
.role {
  display: grid;
  gap: var(--sp-3);
}
.service-head {
  display: flex;
  align-items: flex-start;
  gap: var(--sp-3);
  padding-bottom: var(--sp-3);
  border-bottom: 1px solid var(--line);
}
.service-icon-lg {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 38px;
  height: 38px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-3);
  color: var(--muted);
}
.service-icon {
  width: 16px;
  height: 16px;
}
.service-copy {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.service-title-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}
h4 {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 600;
}
.summary {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: 1.5;
}
</style>
