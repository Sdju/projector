<script setup lang="ts">
import UiButton from "../../../common/ui/UiButton.vue";
import UiCard from "../../../common/ui/UiCard.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import { ROUTINE_DAYS, type RoutineForm } from "../model/routines.ts";

defineProps<{
  form: RoutineForm;
  editing: boolean;
  busy: string;
  editingId?: string;
  canSave: boolean;
}>();
const emit = defineEmits<{ submit: []; cancel: [] }>();
</script>

<template>
  <UiCard as="div" appearance="frame" class="routine-form">
    <UiField v-slot="{ control }" label="название">
      <UiControl v-bind="control" v-model="form.name" placeholder="Утренний brief" />
    </UiField>
    <UiField v-slot="{ control }" label="расписание">
      <UiControl v-bind="control" as="select" v-model="form.type">
        <option value="interval">Интервал</option>
        <option value="fixed_time">Фиксированное время</option>
        <option value="once">Один раз</option>
      </UiControl>
    </UiField>
    <UiField v-if="form.type === 'interval'" v-slot="{ control }" label="каждые, минут">
      <UiControl v-bind="control" type="number" min="1" step="1" v-model.number="form.minutes" />
    </UiField>
    <UiField v-if="form.type === 'fixed_time'" v-slot="{ control }" label="время">
      <UiControl v-bind="control" type="time" v-model="form.timeOfDay" />
    </UiField>
    <div v-if="form.type === 'fixed_time'" class="weekdays">
      <label v-for="day in ROUTINE_DAYS" :key="day.value" class="weekday">
        <input v-model="form.weekdays" type="checkbox" :value="day.value" />
        {{ day.label }}
      </label>
    </div>
    <UiField v-if="form.type === 'once'" v-slot="{ control }" label="когда">
      <UiControl v-bind="control" type="datetime-local" v-model="form.onceAt" />
    </UiField>
    <UiField
      v-slot="{ control }"
      label="промпт"
      hint="Отправляется в Home Chat бота с ролью и памятью бота."
    >
      <UiControl
        v-bind="control"
        as="textarea"
        rows="4"
        spellcheck="false"
        v-model="form.prompt"
        placeholder="Собери утренний brief по проекту: что изменилось и что требует решения."
      />
    </UiField>
    <UiInline wrap>
      <UiButton
        appearance="solid"
        :busy="editing ? busy === editingId : busy === 'create'"
        :disabled="!canSave"
        :data-command="editing ? 'ide.agent.bot.routine.update' : 'ide.agent.bot.routine.create'"
        @click="emit('submit')"
      >
        {{ editing ? "Сохранить расписание" : "Создать расписание" }}
      </UiButton>
      <UiButton :disabled="!!busy" @click="emit('cancel')">Отмена</UiButton>
    </UiInline>
  </UiCard>
</template>

<style scoped>
.routine-form {
  display: grid;
  gap: var(--sp-2);
}
.weekdays {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.weekday {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--text-2);
  font-size: var(--fs-xs);
}
</style>
