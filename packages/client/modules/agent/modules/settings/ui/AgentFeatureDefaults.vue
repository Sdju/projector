<script setup lang="ts">
import { UiControl } from "../../../../ui/UiControl/index.ts";
import { UiHint } from "../../../../ui/UiHint/index.ts";
import { UiSettingsSection } from "../../../../ui/UiSettingsSection/index.ts";
import { computed } from "vue";
import { useAgentFeatureDefaults } from "../model/feature-defaults.ts";

/**
 * Defaults of the feature matrix; the chat tab overrides them for its own conversation.
 * An agent's settings page passes its backend and sees only that agent's switches.
 */
const props = defineProps<{ agent?: string }>();
const { data, busy, error, set, commands } = useAgentFeatureDefaults();
const activate = () => commands.scope.activate();
const shown = computed(() =>
  data.value.features
    .map((feature) => ({
      ...feature,
      agents: props.agent
        ? feature.agents.filter((agent) => agent.id === props.agent)
        : feature.agents,
    }))
    .filter((feature) => !props.agent || feature.agents.length),
);

function toggle(feature: string, agent: string, readonly: boolean | undefined, event: Event) {
  if (readonly) return;
  const enabled = (event.target as HTMLInputElement).checked;
  void Promise.resolve(set(feature, agent, enabled)).catch(() => undefined);
}
</script>

<template>
  <UiSettingsSection :activate="activate" :error="error">
    <section v-for="feature in shown" :key="feature.id" class="feature">
      <h3>{{ feature.title }}</h3>
      <p class="summary">{{ feature.summary }}</p>
      <div class="agents">
        <label
          v-for="agent in feature.agents"
          :key="agent.id"
          class="agent"
          :class="{ readonly: agent.readonly }"
          :title="agent.disabledReason"
        >
          <UiControl
            type="checkbox"
            :id="`feature-default-${feature.id}-${agent.id}`"
            :name="feature.id"
            :checked="agent.enabled"
            :disabled="busy === `${feature.id}:${agent.id}` || agent.readonly === true"
            :aria-readonly="agent.readonly || undefined"
            :aria-label="`${feature.title}: ${agent.label}`"
            @change="toggle(feature.id, agent.id, agent.readonly, $event)"
          />
          <span>{{ agent.label }}</span>
        </label>
      </div>
      <p v-if="props.agent && feature.agents[0]?.disabledReason" class="reason">
        {{ feature.agents[0].disabledReason }}
      </p>
    </section>
    <p v-if="!shown.length" class="hint">Возможностей пока нет.</p>
    <UiHint>
      Это умолчания для новых чатов. В табе агента остров «возможности» переопределяет их только для
      текущего чата; кнопка «Как по умолчанию» возвращает к этим значениям. Файл:
      <code>{{ data.file }}</code>
    </UiHint>
  </UiSettingsSection>
</template>

<style scoped>
.feature {
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
}
h3 {
  margin: 0;
  font-size: var(--fs-sm);
  font-weight: 600;
}
.summary {
  margin: 2px 0 var(--sp-3);
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: 1.5;
}
.agents {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2) var(--sp-4);
}
.agent {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  color: var(--text);
  font-size: var(--fs-xs);
  cursor: pointer;
}
.agent.readonly {
  color: var(--faint);
  cursor: not-allowed;
}
.reason {
  margin: var(--sp-2) 0 0;
  color: var(--faint);
  font-size: var(--fs-2xs);
  line-height: 1.4;
}
.hint {
  margin: 0;
  color: var(--faint);
  font-size: var(--fs-2xs);
}
</style>
