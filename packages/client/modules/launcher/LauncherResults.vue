<script setup lang="ts">
import UiActionRow from "../../common/ui/UiActionRow.vue";
import UiStatusDot from "../../common/ui/UiStatusDot.vue";
import { deviceUrl } from "../../common/utilities/device-url.ts";
import type { LaunchItem } from "@ai-projector/core/modules/launcher/index.ts";
import { launchSectionTitles } from "@ai-projector/core/modules/launcher/index.ts";
import { useRouter } from "vue-router";
import { launcherStatusTone } from "./status-tone.ts";

defineProps<{
  items: LaunchItem[];
  loading: boolean;
  busy: boolean;
  focus: boolean;
}>();
const emit = defineEmits<{ launch: [item: LaunchItem]; enter: [item: LaunchItem] }>();
const selected = defineModel<number>("selected", { required: true });
const router = useRouter();
function hrefOf(item: LaunchItem) {
  return item.route ? router.resolve(item.route).href : undefined;
}
/** A modified click keeps the native link; a primary click stays in this surface. */
function activate(event: MouseEvent, item: LaunchItem) {
  if (
    item.route &&
    (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
  )
    return;
  event.preventDefault();
  emit("launch", item);
}
</script>

<template>
  <div
    v-show="!focus"
    id="launch-results"
    class="results"
    role="listbox"
    aria-label="Результаты"
    :aria-busy="loading"
  >
    <template v-for="(item, index) in items" :key="item.id">
      <div
        v-if="item.section && item.section !== items[index - 1]?.section"
        class="section-title"
        role="presentation"
      >
        {{ launchSectionTitles[item.section] }}
      </div>
      <div class="result-wrap">
        <UiActionRow
          interaction="selection"
          padding="var(--sp-3)"
          :id="`launch-option-${index}`"
          :href="hrefOf(item)"
          role="option"
          :aria-selected="index === selected"
          class="result"
          :class="{ selected: index === selected }"
          :disabled="item.route ? undefined : busy || loading"
          tabindex="-1"
          @mousemove="selected = index"
          @click="activate($event, item)"
        >
          <img v-if="item.icon" :src="deviceUrl(item.icon)" alt="" width="36" height="36" />
          <span class="result-copy"
            ><span class="name"
              ><span v-if="item.favorite" class="star" title="В избранном" aria-hidden="true"
                >★</span
              ><UiStatusDot
                v-if="item.status"
                class="status-dot"
                :size="8"
                inline
                shrink
                :tone="launcherStatusTone(item.status.state)"
                :title="item.status.label"
                aria-hidden="true"
              />{{ item.name }}</span
            ><span class="description u-truncate">{{ item.description }}</span></span
          >
          <span v-if="index === selected" class="enter" aria-hidden="true"
            >↵ {{ item.actions?.[0]?.title
            }}<template v-if="item.actions?.[1]">
              · Ctrl+↵ {{ item.actions[1].title }}</template
            ></span
          >
        </UiActionRow>
        <button
          class="result-actions"
          type="button"
          :aria-label="`Действия: ${item.name}`"
          :disabled="busy || loading"
          @click="emit('enter', item)"
        >
          <span aria-hidden="true">⋯</span>
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.results {
  padding: var(--sp-2);
  max-height: 440px;
  overflow-y: auto;
}
.results:empty {
  padding: 0;
}
.result:disabled {
  cursor: wait;
  opacity: 0.65;
}
.result-wrap {
  display: flex;
  align-items: center;
}
.result-wrap .result {
  min-width: 0;
}
.result-actions {
  display: none;
}
.result img {
  object-fit: contain;
  flex-shrink: 0;
}
.result-copy {
  display: flex;
  flex-direction: column;
  gap: var(--sp-1);
  min-width: 0;
  flex: 1;
}
.name {
  font-size: var(--fs-md);
}
.description {
  color: var(--muted);
  font-size: var(--fs-xs);
}
.enter {
  color: var(--muted);
  white-space: nowrap;
}
.section-title {
  padding: var(--sp-3) var(--sp-3) var(--sp-1);
  color: var(--muted);
  font-size: var(--fs-2xs);
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.star {
  margin-right: var(--sp-2);
  color: var(--warn, var(--run));
}
.status-dot {
  margin-right: var(--sp-2);
}
@media (max-width: 600px) {
  .results {
    max-height: none;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .result {
    min-height: 64px;
  }
  .result .name {
    overflow-wrap: anywhere;
  }
  .result .enter {
    display: none;
  }
  .result-actions {
    display: grid;
    place-items: center;
    flex: 0 0 44px;
    height: 44px;
    color: var(--muted);
    font-size: 24px;
    border-radius: var(--r-md);
  }
  .result-actions:active {
    background: var(--active);
  }
}
</style>
