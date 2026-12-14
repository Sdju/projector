<script setup lang="ts">
import { computed, onMounted } from "vue";
import ProjectorIcon from "../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../common/ui/UiBadge.vue";
import UiButton from "../../common/ui/UiButton.vue";
import UiCard from "../../common/ui/UiCard.vue";
import UiControl from "../../common/ui/UiControl.vue";
import UiHeading from "../../common/ui/UiHeading.vue";
import UiHint from "../../common/ui/UiHint.vue";
import UiInline from "../../common/ui/UiInline.vue";
import UiMessage from "../../common/ui/UiMessage.vue";
import UiSpinner from "../../common/ui/UiSpinner.vue";
import UiStack from "../../common/ui/UiStack.vue";
import { commandArgs, useCommandScope } from "../../common/utilities/commands.ts";
import StartProvidersSection from "./StartProvidersSection.vue";
import { useOnboarding, type OnboardingChatTarget } from "./model.ts";

const props = defineProps<{ projectId?: string }>();
const emit = defineEmits<{
  completed: [target: OnboardingChatTarget];
  skipped: [];
  openSettings: [];
}>();

const {
  state,
  agents,
  catalogPlugins,
  selected,
  selectedBackends,
  configuredProviders,
  hasMinimumSubscription,
  loading,
  saving,
  installingPlugin,
  error,
  load,
  setAgentSelected,
  installCatalogPlugin,
  complete,
  skip,
} = useOnboarding();

const pendingCatalogPlugins = computed(() =>
  catalogPlugins.value.filter((plugin) => !plugin.installed || !plugin.enabled || !plugin.trusted),
);

const summaryCopy = computed(() => {
  const parts: string[] = [];
  if (selectedBackends.value.length) parts.push(`агентов: ${selectedBackends.value.length}`);
  if (configuredProviders.value.length)
    parts.push(`провайдеров Projector: ${configuredProviders.value.length}`);
  return parts.length
    ? `Выбрано — ${parts.join(", ")}. Невыбранные внешние агенты будут отключены.`
    : "Выберите хотя бы одного агента или подключите провайдер для Projector, чтобы продолжить.";
});

function pluginActionLabel(plugin: (typeof catalogPlugins.value)[number]): string {
  if (!plugin.installed) return "Установить и включить";
  if (!plugin.trusted && plugin.requiresTrust) return "Доверить и включить";
  return "Включить";
}

async function handleComplete(explicitBackends?: string[]): Promise<OnboardingChatTarget> {
  const target = await complete(explicitBackends);
  emit("completed", target);
  return target;
}

async function handleSkip(): Promise<void> {
  await skip();
  emit("skipped");
}

const commands = useCommandScope("onboarding", () => ({
  surface: "onboarding",
  projectId: props.projectId ?? null,
  ready: hasMinimumSubscription.value,
  completed: state.value?.completed ?? false,
}));

commands.scope.registerCommand({
  id: "ide.onboarding.status",
  palette: false,
  title: "Состояние первичной настройки",
  description:
    "Возвращает текущее состояние стартовой вкладки: обнаруженные агенты, выбранные подписки, плагины из официального каталога и число настроенных провайдеров Projector.",
  run: () => ({
    completed: state.value?.completed ?? false,
    hasMinimumSubscription: hasMinimumSubscription.value,
    selectedBackends: selectedBackends.value,
    configuredProviders: configuredProviders.value.length,
    agents: agents.value,
    catalogPlugins: catalogPlugins.value,
  }),
});

commands.scope.registerCommand({
  id: "ide.onboarding.plugin.install",
  title: "Установить официальный плагин-агент",
  description:
    "Устанавливает, доверяет и включает официальный плагин-агент из каталога (например, @ai-projector/claude-code-agent или @ai-projector/cursor-agent) на стартовой вкладке.",
  arguments: { name: "Имя пакета плагина из официального каталога" },
  enabled: () => !installingPlugin.value && !saving.value,
  run: async (value) => {
    const { name } = commandArgs(value);
    if (typeof name !== "string" || !name) throw new Error("Укажите имя плагина (name)");
    const plugin = catalogPlugins.value.find((item) => item.name === name);
    if (!plugin) throw new Error(`Плагин не найден в официальном каталоге: ${name}`);
    await installCatalogPlugin(plugin);
    return { name, installed: true };
  },
});

commands.scope.registerCommand({
  id: "ide.onboarding.complete",
  title: "Завершить первичную настройку Projector",
  description:
    "Сохраняет выбранные подписки (отключает невыбранных внешних агентов), закрывает стартовую вкладку и открывает чат с выбранным агентом. Требует хотя бы одного агента или провайдер Projector.",
  arguments: {
    enabledBackends: "Необязательный массив id внешних агентов, которые нужно оставить включёнными",
  },
  enabled: () => !saving.value && !installingPlugin.value,
  run: async (value) => {
    const raw = commandArgs(value).enabledBackends;
    const explicit = Array.isArray(raw)
      ? raw.filter((id): id is string => typeof id === "string")
      : undefined;
    if (explicit === undefined && !hasMinimumSubscription.value) {
      throw new Error("Активируйте хотя бы одного агента или настройте провайдер для Projector");
    }
    return handleComplete(explicit);
  },
});

commands.scope.registerCommand({
  id: "ide.onboarding.skip",
  title: "Пропустить первичную настройку",
  description:
    "Помечает первичную настройку как завершённую без изменения текущих агентов и закрывает стартовую вкладку.",
  enabled: () => !saving.value && !installingPlugin.value,
  run: () => handleSkip(),
});

onMounted(() => void load());
</script>

<template>
  <div class="start-page" @pointerdown="commands.scope.activate()">
    <UiStack class="start-shell" :gap="5">
      <header class="start-header">
        <UiStack :gap="2">
          <UiInline :gap="2" justify="normal">
            <ProjectorIcon name="sparkles" class="header-icon" aria-hidden="true" />
            <UiHeading :level="1">Быстрый старт Projector</UiHeading>
          </UiInline>
          <p class="lead">
            Активируйте только те подписки и агенты, которыми реально пользуетесь — лишние адаптеры
            будут скрыты. Достаточно подключить хотя бы одного агента или API-провайдера для
            Projector: дальше агент поможет донастроить всё остальное.
          </p>
        </UiStack>
      </header>

      <div v-if="loading && !state" class="loading-row">
        <UiSpinner label="Проверка подписок" />
        <span>Проверяем установленные агенты и провайдеры…</span>
      </div>

      <template v-else>
        <section class="start-section" aria-labelledby="onboarding-agents-heading">
          <UiStack :gap="3">
            <div>
              <UiHeading id="onboarding-agents-heading" :level="2">
                1. Внешние кодовые агенты
              </UiHeading>
              <UiHint>
                Отметьте агентов, на которых у вас есть подписка. Невыбранные адаптеры отключатся,
                чтобы не засорять меню сессий и индикаторы лимитов.
              </UiHint>
            </div>

            <div class="agent-grid">
              <label
                v-for="agent in agents"
                :key="agent.backend"
                class="agent-card"
                :class="{ active: selected[agent.backend] }"
              >
                <UiControl
                  type="checkbox"
                  :checked="Boolean(selected[agent.backend])"
                  :disabled="saving"
                  :aria-label="`Активировать ${agent.title}`"
                  @change="
                    setAgentSelected(agent.backend, ($event.target as HTMLInputElement).checked)
                  "
                />
                <ProjectorIcon :name="agent.icon" class="agent-icon" aria-hidden="true" />
                <span class="agent-copy">
                  <span class="agent-top">
                    <span class="agent-title">{{ agent.title }}</span>
                    <UiBadge :tone="agent.installed ? 'info' : 'neutral'">
                      {{ agent.installed ? "CLI найден" : "CLI не найден" }}
                    </UiBadge>
                  </span>
                  <span v-if="agent.caption" class="agent-caption">{{ agent.caption }}</span>
                </span>
              </label>
            </div>

            <div v-if="pendingCatalogPlugins.length" class="plugin-catalog">
              <span class="sublabel">Официальные плагины-агенты (подключение в один клик)</span>
              <div class="plugin-list">
                <div v-for="plugin in pendingCatalogPlugins" :key="plugin.name" class="plugin-row">
                  <div class="plugin-copy">
                    <UiInline :gap="2" justify="normal" wrap>
                      <span class="plugin-name">{{ plugin.name }}</span>
                      <UiBadge mono>v{{ plugin.version }}</UiBadge>
                    </UiInline>
                    <span v-if="plugin.description" class="plugin-desc">{{
                      plugin.description
                    }}</span>
                  </div>
                  <UiButton
                    size="sm"
                    :busy="installingPlugin === plugin.name"
                    :disabled="Boolean(installingPlugin) || saving"
                    @click="commands.run('ide.onboarding.plugin.install', { name: plugin.name })"
                  >
                    {{ pluginActionLabel(plugin) }}
                  </UiButton>
                </div>
              </div>
            </div>
          </UiStack>
        </section>

        <section class="start-section" aria-labelledby="onboarding-providers-heading">
          <UiStack :gap="3">
            <div>
              <UiHeading id="onboarding-providers-heading" :level="2">
                2. Подписка или API для агента Projector
              </UiHeading>
              <UiHint>
                Если у вас нет внешнего CLI-агента (или нужен встроенный агент Projector),
                подключите OpenAI API, DeepSeek, OpenRouter, подписку ChatGPT, Qwen Cloud или
                локальную модель.
              </UiHint>
            </div>
            <StartProvidersSection @saved="void load()" />
          </UiStack>
        </section>

        <UiCard :tone="hasMinimumSubscription ? 'neutral' : 'warning'" density="notice">
          <UiInline justify="between" :gap="3" wrap>
            <span class="readiness-copy">{{ summaryCopy }}</span>
            <UiInline :gap="2" wrap>
              <UiButton
                appearance="quiet"
                size="sm"
                :disabled="saving || Boolean(installingPlugin)"
                @click="emit('openSettings')"
              >
                Все настройки
              </UiButton>
              <UiButton
                appearance="outline"
                tone="muted"
                :disabled="saving || Boolean(installingPlugin)"
                @click="commands.run('ide.onboarding.skip')"
              >
                Пропустить пока
              </UiButton>
              <UiButton
                appearance="solid"
                :busy="saving"
                :disabled="!hasMinimumSubscription || Boolean(installingPlugin)"
                @click="commands.run('ide.onboarding.complete')"
              >
                Готово — открыть чат
              </UiButton>
            </UiInline>
          </UiInline>
        </UiCard>

        <UiMessage v-if="error" tone="danger" size="xs" flush role="alert">{{ error }}</UiMessage>
      </template>
    </UiStack>
  </div>
</template>

<style scoped>
.start-page {
  width: 100%;
  padding: var(--sp-6) var(--sp-5) var(--sp-8);
}
.start-shell {
  width: min(760px, 100%);
  margin: 0 auto;
}
.start-header {
  padding-bottom: var(--sp-4);
  border-bottom: 1px solid var(--line);
}
.header-icon {
  width: 22px;
  height: 22px;
  color: var(--info);
  flex-shrink: 0;
}
.lead {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-sm);
  line-height: 1.5;
}
.loading-row {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-5) 0;
  color: var(--muted);
  font-size: var(--fs-sm);
}
.start-section {
  padding-bottom: var(--sp-4);
  border-bottom: 1px solid var(--line);
}
.agent-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: var(--sp-2);
}
.agent-card {
  display: flex;
  align-items: flex-start;
  gap: var(--sp-3);
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  cursor: pointer;
  transition:
    border-color 0.14s ease,
    background-color 0.14s ease;
}
.agent-card:hover {
  border-color: var(--line-strong);
}
.agent-card.active {
  border-color: color-mix(in srgb, var(--info) 55%, var(--line));
  background: color-mix(in srgb, var(--info) 6%, var(--bg-2));
}
.agent-icon {
  width: 20px;
  height: 20px;
  margin-top: 2px;
  color: var(--muted);
  flex-shrink: 0;
}
.agent-card.active .agent-icon {
  color: var(--text);
}
.agent-copy {
  display: grid;
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.agent-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.agent-title {
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 500;
}
.agent-caption {
  color: var(--muted);
  font-size: var(--fs-2xs);
  line-height: 1.4;
}
.plugin-catalog {
  display: grid;
  gap: var(--sp-2);
  margin-top: var(--sp-1);
}
.sublabel {
  color: var(--faint);
  font-size: var(--fs-2xs);
  letter-spacing: 0.02em;
  text-transform: uppercase;
}
.plugin-list {
  display: grid;
  gap: var(--sp-2);
}
.plugin-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: var(--sp-2) var(--sp-3);
  border: 1px dashed var(--line-strong);
  border-radius: var(--r-md);
  background: var(--bg);
}
.plugin-copy {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.plugin-name {
  color: var(--text);
  font-size: var(--fs-xs);
  font-weight: 500;
}
.plugin-desc {
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.readiness-copy {
  color: var(--text);
  font-size: var(--fs-xs);
  line-height: 1.4;
}
</style>
