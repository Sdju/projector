<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import {
  providerModelCapabilityTitle,
  providerModelKindOf,
  providerModelKindTitle,
} from "@ai-projector/core/modules/providers/catalog/index.ts";
import type { ModelRow } from "../model/model-facts.ts";
import { capabilityIcon, kindIcon, modalityIcon, modalityTitle } from "../model/model-facts.ts";

defineProps<{ row: ModelRow }>();
</script>

<template>
  <div v-if="row.info" class="passport">
    <UiInline wrap justify="between" :gap="2">
      <UiInline wrap :gap="2">
        <span class="passport-kind">
          <ProjectorIcon :name="kindIcon(providerModelKindOf(row.info))" aria-hidden="true" />
          {{ providerModelKindTitle(providerModelKindOf(row.info)) }}
        </span>
        <span
          v-if="(row.info.input ?? []).length || (row.info.output ?? []).length"
          class="modality-flow"
        >
          <span
            v-for="item in row.info.input ?? []"
            :key="`in-${item}`"
            class="modality-icon"
            :title="modalityTitle('вход', item)"
            :aria-label="modalityTitle('вход', item)"
            role="img"
          >
            <ProjectorIcon :name="modalityIcon(item)" />
          </span>
          <ProjectorIcon
            v-if="(row.info.input ?? []).length && (row.info.output ?? []).length"
            name="arrow-right"
            class="flow-arrow"
            aria-hidden="true"
          />
          <span
            v-for="item in row.info.output ?? []"
            :key="`out-${item}`"
            class="modality-icon"
            :title="modalityTitle('выход', item)"
            :aria-label="modalityTitle('выход', item)"
            role="img"
          >
            <ProjectorIcon :name="modalityIcon(item)" />
          </span>
        </span>
      </UiInline>
      <UiInline wrap :gap="2" class="passport-links">
        <a
          v-if="row.info.source"
          :href="row.info.source"
          target="_blank"
          rel="noreferrer"
          class="passport-link"
        >
          каталог
          <ProjectorIcon name="external-link" class="tiny-icon" aria-hidden="true" />
        </a>
        <span v-if="row.info.checkedAt" class="passport-date">
          {{ row.info.checkedAt }}
        </span>
      </UiInline>
    </UiInline>

    <p v-if="row.info.description" class="passport-desc">{{ row.info.description }}</p>
    <p v-if="row.info.priceNote" class="passport-note">{{ row.info.priceNote }}</p>

    <UiInline v-if="row.facts?.capabilities.length" wrap :gap="1" class="passport-caps">
      <span v-for="cap in row.facts.capabilities" :key="cap" class="cap-chip">
        <ProjectorIcon :name="capabilityIcon(cap)" class="tiny-icon" aria-hidden="true" />
        {{ providerModelCapabilityTitle(cap) }}
      </span>
    </UiInline>
  </div>
</template>

<style scoped>
.tiny-icon {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}
.passport {
  display: grid;
  gap: 6px;
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--bg) 55%, transparent);
}

.passport-kind {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 6px;
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  color: var(--text-2);
  font-size: var(--fs-2xs);
  font-weight: 600;
}

.passport-kind :deep(.projector-icon) {
  width: 13px;
  height: 13px;
}

.modality-flow {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.modality-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  color: var(--text-2);
}

.modality-icon :deep(.projector-icon),
.flow-arrow {
  width: 14px;
  height: 14px;
}

.flow-arrow {
  color: var(--faint);
}

.passport-links {
  font-size: var(--fs-2xs);
  color: var(--faint);
}

.passport-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--accent);
  text-decoration: none;
}

.passport-link:hover {
  text-decoration: underline;
}

.passport-desc,
.passport-note {
  margin: 0;
  font-size: var(--fs-xs);
  line-height: 1.45;
}

.passport-desc {
  color: var(--text-2);
}

.passport-note {
  color: var(--muted);
}

.passport-caps {
  padding-top: 2px;
}

.cap-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border: 1px solid var(--line);
  border-radius: var(--r-full);
  background: var(--bg-2);
  color: var(--text-2);
  font-size: var(--fs-2xs);
}
</style>
