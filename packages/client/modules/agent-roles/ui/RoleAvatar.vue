<script setup lang="ts">
import { computed, ref, watch } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import {
  roleAvatarUrl,
  type AgentRoleAvatar,
  type AgentRoleAvatarColor,
} from "@ai-projector/core/modules/agent-role/index.ts";

const props = withDefaults(
  defineProps<{
    avatar?: AgentRoleAvatar;
    name: string;
    fallbackIcon?: string;
    size?: number;
  }>(),
  { size: 28 },
);

const imageFailed = ref(false);
watch(
  () => (props.avatar?.kind === "image" ? props.avatar.value : ""),
  () => {
    imageFailed.value = false;
  },
);

const tone = computed<AgentRoleAvatarColor>(() => {
  if (!props.avatar || props.avatar.kind === "image") return "neutral";
  return props.avatar.color ?? "neutral";
});

const imageSrc = computed(() =>
  props.avatar?.kind === "image" ? roleAvatarUrl(props.avatar.value) : "",
);

const initial = computed(() => {
  const clean = props.name.trim();
  return clean ? clean.slice(0, 1).toUpperCase() : "?";
});

const boxStyle = computed(() => ({
  width: `${props.size}px`,
  height: `${props.size}px`,
  fontSize: `${Math.max(10, Math.round(props.size * 0.48))}px`,
}));

const iconStyle = computed(() => {
  const px = Math.max(12, Math.round(props.size * 0.56));
  return { width: `${px}px`, height: `${px}px` };
});
</script>

<template>
  <span
    class="role-avatar"
    :class="[`tone-${tone}`, { 'is-image': avatar?.kind === 'image' && !imageFailed }]"
    :style="boxStyle"
    :title="name"
  >
    <img
      v-if="avatar?.kind === 'image' && !imageFailed"
      :src="imageSrc"
      :alt="name"
      loading="lazy"
      @error="imageFailed = true"
    />
    <span v-else-if="avatar?.kind === 'emoji'" class="emoji" aria-hidden="true">{{
      avatar.value
    }}</span>
    <ProjectorIcon
      v-else-if="avatar?.kind === 'icon'"
      :name="avatar.value"
      class="icon"
      :style="iconStyle"
      aria-hidden="true"
    />
    <ProjectorIcon
      v-else-if="fallbackIcon"
      :name="fallbackIcon"
      class="icon"
      :style="iconStyle"
      aria-hidden="true"
    />
    <span v-else class="initial" aria-hidden="true">{{ initial }}</span>
  </span>
</template>

<style scoped>
.role-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border-radius: calc(var(--r-md) + 2px);
  overflow: hidden;
  border: 1px solid var(--line);
  background: var(--bg-3);
  color: var(--text);
  line-height: 1;
  user-select: none;
}
.role-avatar.is-image {
  border-color: var(--line);
  background: var(--bg-2);
}
.role-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.emoji {
  line-height: 1;
}
.initial {
  font-weight: 600;
  letter-spacing: -0.02em;
}
.tone-blue {
  background: color-mix(in srgb, var(--info, #3b82f6) 16%, var(--bg-2));
  border-color: color-mix(in srgb, var(--info, #3b82f6) 40%, var(--line));
  color: var(--info, #3b82f6);
}
.tone-violet {
  background: color-mix(in srgb, #8b5cf6 16%, var(--bg-2));
  border-color: color-mix(in srgb, #8b5cf6 40%, var(--line));
  color: #8b5cf6;
}
.tone-emerald {
  background: color-mix(in srgb, var(--run, #10b981) 16%, var(--bg-2));
  border-color: color-mix(in srgb, var(--run, #10b981) 40%, var(--line));
  color: var(--run, #10b981);
}
.tone-amber {
  background: color-mix(in srgb, var(--warn, #f59e0b) 16%, var(--bg-2));
  border-color: color-mix(in srgb, var(--warn, #f59e0b) 40%, var(--line));
  color: var(--warn, #f59e0b);
}
.tone-rose {
  background: color-mix(in srgb, var(--err, #ef4444) 16%, var(--bg-2));
  border-color: color-mix(in srgb, var(--err, #ef4444) 40%, var(--line));
  color: var(--err, #ef4444);
}
.tone-cyan {
  background: color-mix(in srgb, #06b6d4 16%, var(--bg-2));
  border-color: color-mix(in srgb, #06b6d4 40%, var(--line));
  color: #06b6d4;
}
</style>
