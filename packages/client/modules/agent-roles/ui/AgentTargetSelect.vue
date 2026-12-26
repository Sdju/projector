<script setup lang="ts">
import { computed } from "vue";
import { UiControl } from "../../ui/UiControl/index.ts";
import {
  decodeAgentTarget,
  encodeAgentTarget,
  type AgentTargetOption,
  type AgentTargetValue,
} from "../model/target-select.ts";

defineOptions({ inheritAttrs: false });

const props = defineProps<{
  modelValue: AgentTargetValue;
  defaultLabel?: string;
  routers?: readonly AgentTargetOption[];
  models?: readonly AgentTargetOption[];
  roles?: readonly AgentTargetOption[];
  disabled?: boolean;
}>();

const emit = defineEmits<{
  "update:modelValue": [value: AgentTargetValue];
}>();

const encodedValue = computed(() => encodeAgentTarget(props.modelValue));

const routerItems = computed<AgentTargetOption[]>(() => {
  const list = [...(props.routers ?? [])];
  if (props.modelValue.kind === "router") {
    const id = props.modelValue.id;
    if (id && !list.some((item) => item.value === id)) {
      list.push({ value: id, label: `Роутер недоступен · ${id}` });
    }
  }
  return list;
});

const modelItems = computed<AgentTargetOption[]>(() => {
  const list = [...(props.models ?? [])];
  if (props.modelValue.kind === "model") {
    const value = props.modelValue.value;
    if (value && !list.some((item) => item.value === value)) {
      list.push({ value, label: `${value} — недоступна` });
    }
  }
  return list;
});

const roleItems = computed<AgentTargetOption[]>(() => {
  const list = [...(props.roles ?? [])];
  if (props.modelValue.kind === "role") {
    const id = props.modelValue.id;
    if (id && !list.some((item) => item.value === id)) {
      list.push({ value: id, label: `Роль недоступна · ${id}` });
    }
  }
  return list;
});

const showGroups = computed(() => {
  const count =
    (routerItems.value.length > 0 ? 1 : 0) +
    (modelItems.value.length > 0 ? 1 : 0) +
    (roleItems.value.length > 0 ? 1 : 0);
  return count > 1 || routerItems.value.length > 0 || roleItems.value.length > 0;
});

function onChange(event: Event) {
  emit("update:modelValue", decodeAgentTarget((event.target as HTMLSelectElement).value));
}
</script>

<template>
  <UiControl
    as="select"
    v-bind="$attrs"
    :value="encodedValue"
    :disabled="disabled"
    @change="onChange"
  >
    <option v-if="defaultLabel !== undefined" value="">{{ defaultLabel }}</option>

    <template v-if="showGroups">
      <optgroup v-if="routerItems.length" label="Роутеры">
        <option
          v-for="item in routerItems"
          :key="`router:${item.value}`"
          :value="`router:${item.value}`"
        >
          {{ item.label }}
        </option>
      </optgroup>
      <optgroup v-if="modelItems.length" label="Модели">
        <option
          v-for="item in modelItems"
          :key="`model:${item.value}`"
          :value="`model:${item.value}`"
        >
          {{ item.label }}
        </option>
      </optgroup>
      <optgroup v-if="roleItems.length" label="Роли">
        <option v-for="item in roleItems" :key="`role:${item.value}`" :value="`role:${item.value}`">
          {{ item.label }}
        </option>
      </optgroup>
    </template>
    <template v-else>
      <option
        v-for="item in modelItems"
        :key="`model:${item.value}`"
        :value="`model:${item.value}`"
      >
        {{ item.label }}
      </option>
    </template>
  </UiControl>
</template>
