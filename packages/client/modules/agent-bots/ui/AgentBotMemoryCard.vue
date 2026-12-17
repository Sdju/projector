<script setup lang="ts">
import { computed } from "vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiCard from "../../../common/ui/UiCard.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiHint from "../../../common/ui/UiHint.vue";

const props = defineProps<{
  memory: string;
  draft: string;
  busy: boolean;
  saving: boolean;
}>();
const emit = defineEmits<{
  "update:draft": [value: string];
  save: [];
  forget: [fact: string];
}>();

const facts = computed(() => props.memory.split("\n").filter((line) => line.trim()));
</script>

<template>
  <UiCard as="section" appearance="frame" class="memory-card">
    <h3>Память</h3>
    <UiHint>
      Короткие устойчивые заметки бота. Они передаются в каждый новый ход Home Chat; секреты здесь
      хранить нельзя.
    </UiHint>
    <UiField v-slot="{ control }" label="заметки бота">
      <UiControl
        v-bind="control"
        as="textarea"
        rows="7"
        :model-value="draft"
        spellcheck="false"
        :disabled="saving"
        placeholder="Например: перед ревью сначала проверяй diff"
        @update:model-value="emit('update:draft', String($event ?? ''))"
      />
    </UiField>
    <UiButton
      appearance="solid"
      :disabled="busy || draft === memory"
      data-command="ide.agent.bot.memory.save"
      @click="emit('save')"
    >
      Сохранить память
    </UiButton>
    <div v-if="facts.length" class="facts">
      <div v-for="fact in facts" :key="fact" class="fact">
        <span>{{ fact }}</span>
        <UiButton
          appearance="quiet"
          size="sm"
          :disabled="busy"
          :aria-label="`Забыть: ${fact}`"
          @click="emit('forget', fact)"
        >
          Забыть
        </UiButton>
      </div>
    </div>
  </UiCard>
</template>

<style scoped>
.memory-card {
  display: grid;
  gap: var(--sp-3);
  margin-bottom: var(--sp-3);
  padding: var(--sp-4);
}
.memory-card h3 {
  margin: 0;
}
.facts {
  display: grid;
  gap: var(--sp-2);
}
.fact {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  border-top: 1px solid var(--line);
  padding-top: var(--sp-2);
}
</style>
