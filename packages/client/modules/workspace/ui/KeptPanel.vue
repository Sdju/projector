<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch, type Component } from "vue";
import UiPanel from "../../../common/ui/UiPanel.vue";
import TabReadoutScope from "../../../common/ui/TabReadoutScope.vue";
import type { PanelHosts } from "../panel-hosts.ts";

type MovableParent = HTMLElement & {
  moveBefore?: (node: Node, child: Node | null) => void;
};

const props = defineProps<{
  id: string;
  to?: HTMLElement | null;
  registry?: PanelHosts;
  component: Component;
  viewProps?: Record<string, unknown>;
  scroll?: boolean;
  ownKeys?: boolean;
}>();
const parking = ref<HTMLElement>();
const panel = ref<HTMLElement | { element?: HTMLElement }>();
let positions: { element: HTMLElement; top: number; left: number }[] = [];

function element() {
  return panel.value instanceof HTMLElement ? panel.value : panel.value?.element;
}
function capture() {
  const root = element();
  if (!root) return;
  positions = [root, ...root.querySelectorAll<HTMLElement>("*")]
    .filter((item) => item.scrollTop || item.scrollLeft)
    .map((item) => ({ element: item, top: item.scrollTop, left: item.scrollLeft }));
}
function moveInto(container: HTMLElement, node: HTMLElement) {
  if (node.parentNode === container) return;
  const parent = container as MovableParent;
  if (typeof parent.moveBefore === "function" && node.isConnected && container.isConnected) {
    parent.moveBefore(node, null);
  } else {
    container.appendChild(node);
  }
}
function syncHost(to: HTMLElement | null) {
  const root = element();
  const destination = to ?? parking.value;
  if (!root || !destination) return;
  moveInto(destination, root);
  if (!to || !positions.length) return;
  for (const position of positions) {
    position.element.scrollTop = position.top;
    position.element.scrollLeft = position.left;
  }
}
const target = () =>
  props.registry ? (props.registry.hosts[props.id] ?? null) : (props.to ?? null);

onMounted(() => syncHost(target()));
// Synchronous flush parks the panel while its old PanelHost is still connected to the document,
// so moveBefore keeps iframes alive instead of letting the unmounting host disconnect them.
watch(target, (to) => syncHost(to), { flush: "sync" });
onBeforeUnmount(() => {
  const root = element();
  if (root && parking.value && root.parentNode !== parking.value) {
    parking.value.appendChild(root);
  }
});
</script>

<template>
  <div ref="parking" class="kept-parking">
    <component
      :is="scroll ? 'div' : UiPanel"
      ref="panel"
      v-bind="scroll ? {} : { as: 'div', sizing: 'flex' }"
      :class="scroll ? 'kept-scroll' : 'kept-panel'"
      :data-own-keys="ownKeys || undefined"
      @scroll.capture="capture"
    >
      <TabReadoutScope :tab-key="id">
        <component :is="component" v-bind="viewProps" />
      </TabReadoutScope>
    </component>
  </div>
</template>

<style scoped>
.kept-parking {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
}
.kept-scroll {
  container-type: inline-size;
  height: 100%;
  overflow: auto;
  padding: var(--sp-4);
}
</style>
