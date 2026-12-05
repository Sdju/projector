<script setup lang="ts">
import { computed, ref } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import RoleAvatar from "./RoleAvatar.vue";
import { uploadRoleAvatar } from "../api/roles.ts";
import {
  AGENT_ROLE_AVATAR_COLORS,
  type AgentRoleAvatar,
  type AgentRoleAvatarColor,
} from "@ai-projector/core/modules/agent-role/index.ts";

const props = defineProps<{
  modelValue?: AgentRoleAvatar;
  name: string;
  fallbackIcon?: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{ "update:modelValue": [value: AgentRoleAvatar | undefined] }>();

type Mode = "auto" | "icon" | "emoji" | "image";

const ICONS = [
  "bot",
  "brain",
  "sparkles",
  "code",
  "terminal",
  "cpu",
  "database",
  "search",
  "eye",
  "shield",
  "scale",
  "stethoscope",
  "git-branch",
  "git-pull-request",
  "file-code",
  "list-checks",
  "palette",
  "pencil",
  "puzzle",
  "workflow",
  "zap",
  "star",
  "globe",
] as const;

const EMOJIS = ["🤖", "🧠", "🔍", "🧪", "🛠️", "📝", "🎨", "🛡️", "⚡", "🚀", "📐", "🦉"] as const;

const COLOR_LABELS: Record<AgentRoleAvatarColor, string> = {
  neutral: "Нейтральный",
  blue: "Синий",
  violet: "Фиолетовый",
  emerald: "Зелёный",
  amber: "Янтарный",
  rose: "Розовый",
  cyan: "Бирюзовый",
};

const fileInput = ref<HTMLInputElement>();
const uploading = ref(false);
const uploadError = ref("");

const mode = computed<Mode>(() => props.modelValue?.kind ?? "auto");
const currentColor = computed<AgentRoleAvatarColor>(() =>
  props.modelValue && props.modelValue.kind !== "image"
    ? (props.modelValue.color ?? "neutral")
    : "neutral",
);

function setMode(next: Mode) {
  uploadError.value = "";
  if (next === "auto") {
    emit("update:modelValue", undefined);
    return;
  }
  if (next === "icon") {
    emit("update:modelValue", {
      kind: "icon",
      value: props.modelValue?.kind === "icon" ? props.modelValue.value : "sparkles",
      color: currentColor.value,
    });
    return;
  }
  if (next === "emoji") {
    emit("update:modelValue", {
      kind: "emoji",
      value: props.modelValue?.kind === "emoji" ? props.modelValue.value : "🤖",
      color: currentColor.value,
    });
    return;
  }
  if (next === "image") {
    fileInput.value?.click();
  }
}

function setColor(color: AgentRoleAvatarColor) {
  if (!props.modelValue || props.modelValue.kind === "image") return;
  emit("update:modelValue", { ...props.modelValue, color });
}

function setIcon(icon: string) {
  emit("update:modelValue", { kind: "icon", value: icon, color: currentColor.value });
}

function setEmoji(emoji: string) {
  const clean = emoji.trim();
  if (!clean) return;
  emit("update:modelValue", {
    kind: "emoji",
    value: clean.slice(0, 16),
    color: currentColor.value,
  });
}

function onEmojiInput(event: Event) {
  const value = (event.target as HTMLInputElement).value.trim();
  if (value) setEmoji(value);
}

async function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  uploadError.value = "";
  if (file.size > 2 * 1024 * 1024) {
    uploadError.value = "Файл слишком большой (максимум 2 МБ)";
    return;
  }
  uploading.value = true;
  try {
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        const comma = result.indexOf(",");
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.onerror = () => reject(new Error("Не удалось прочитать файл"));
      reader.readAsDataURL(file);
    });
    const saved = await uploadRoleAvatar(base64, file.type || "image/png");
    emit("update:modelValue", { kind: "image", value: saved.file });
  } catch (cause) {
    uploadError.value = cause instanceof Error ? cause.message : "Не удалось загрузить аватар";
  } finally {
    uploading.value = false;
  }
}
</script>

<template>
  <div class="avatar-picker">
    <div class="preview-row">
      <RoleAvatar
        :avatar="modelValue"
        :name="name || 'Роль'"
        :fallback-icon="fallbackIcon"
        :size="48"
      />
      <div class="mode-bar" role="radiogroup" aria-label="Тип аватара">
        <button
          type="button"
          class="mode-btn"
          :class="{ active: mode === 'auto' }"
          :disabled="disabled || uploading"
          @click="setMode('auto')"
        >
          Авто
        </button>
        <button
          type="button"
          class="mode-btn"
          :class="{ active: mode === 'icon' }"
          :disabled="disabled || uploading"
          @click="setMode('icon')"
        >
          Иконка
        </button>
        <button
          type="button"
          class="mode-btn"
          :class="{ active: mode === 'emoji' }"
          :disabled="disabled || uploading"
          @click="setMode('emoji')"
        >
          Эмодзи
        </button>
        <button
          type="button"
          class="mode-btn"
          :class="{ active: mode === 'image' }"
          :disabled="disabled || uploading"
          @click="setMode('image')"
        >
          {{ uploading ? "Загрузка…" : "Картинка" }}
        </button>
      </div>
      <input
        ref="fileInput"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        class="hidden-file"
        @change="onFileChange"
      />
    </div>

    <div v-if="mode === 'icon' || mode === 'emoji'" class="palette-row" aria-label="Цвет акцента">
      <span class="sublabel">Цвет</span>
      <div class="swatches">
        <button
          v-for="color in AGENT_ROLE_AVATAR_COLORS"
          :key="color"
          type="button"
          class="swatch"
          :class="[`swatch-${color}`, { active: currentColor === color }]"
          :title="COLOR_LABELS[color]"
          :aria-label="COLOR_LABELS[color]"
          :disabled="disabled"
          @click="setColor(color)"
        />
      </div>
    </div>

    <div v-if="mode === 'icon'" class="grid-picker">
      <button
        v-for="icon in ICONS"
        :key="icon"
        type="button"
        class="pick-tile"
        :class="{ active: modelValue?.kind === 'icon' && modelValue.value === icon }"
        :title="icon"
        :disabled="disabled"
        @click="setIcon(icon)"
      >
        <ProjectorIcon :name="icon" class="tile-icon" aria-hidden="true" />
      </button>
    </div>

    <div v-else-if="mode === 'emoji'" class="emoji-section">
      <div class="grid-picker">
        <button
          v-for="emoji in EMOJIS"
          :key="emoji"
          type="button"
          class="pick-tile emoji-tile"
          :class="{ active: modelValue?.kind === 'emoji' && modelValue.value === emoji }"
          :disabled="disabled"
          @click="setEmoji(emoji)"
        >
          {{ emoji }}
        </button>
      </div>
      <div class="custom-emoji">
        <UiControl
          :value="modelValue?.kind === 'emoji' ? modelValue.value : ''"
          :disabled="disabled"
          maxlength="16"
          placeholder="Свой эмодзи…"
          aria-label="Свой эмодзи"
          @input="onEmojiInput"
        />
      </div>
    </div>

    <div v-else-if="mode === 'image'" class="image-actions">
      <UiButton
        appearance="outline"
        size="sm"
        :busy="uploading"
        :disabled="disabled || uploading"
        @click="fileInput?.click()"
      >
        Загрузить другую картинку
      </UiButton>
      <span class="hint">PNG, JPEG, WebP или GIF до 2 МБ</span>
    </div>

    <UiMessage v-if="uploadError" tone="danger" size="xs" flush role="alert">{{
      uploadError
    }}</UiMessage>
  </div>
</template>

<style scoped>
.avatar-picker {
  display: grid;
  gap: var(--sp-3);
}
.preview-row {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  flex-wrap: wrap;
}
.mode-bar {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  gap: 2px;
}
.mode-btn {
  padding: 4px 10px;
  border: 0;
  border-radius: calc(var(--r-md) - 2px);
  background: transparent;
  color: var(--muted);
  font-size: var(--fs-2xs);
  font-weight: 500;
  cursor: pointer;
}
.mode-btn:hover:not(:disabled) {
  color: var(--text);
}
.mode-btn.active {
  background: var(--bg-4, var(--active));
  color: var(--text);
}
.hidden-file {
  display: none;
}
.palette-row {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
}
.sublabel {
  color: var(--faint);
  font-size: var(--fs-2xs);
}
.swatches {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}
.swatch {
  width: 18px;
  height: 18px;
  border-radius: var(--r-full);
  border: 2px solid transparent;
  cursor: pointer;
  padding: 0;
}
.swatch.active {
  box-shadow:
    0 0 0 2px var(--bg),
    0 0 0 3.5px var(--text);
}
.swatch-neutral {
  background: var(--muted);
}
.swatch-blue {
  background: var(--info, #3b82f6);
}
.swatch-violet {
  background: #8b5cf6;
}
.swatch-emerald {
  background: var(--run, #10b981);
}
.swatch-amber {
  background: var(--warn, #f59e0b);
}
.swatch-rose {
  background: var(--err, #ef4444);
}
.swatch-cyan {
  background: #06b6d4;
}
.grid-picker {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-1);
}
.pick-tile {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--bg-2);
  color: var(--muted);
  cursor: pointer;
  padding: 0;
}
.pick-tile:hover:not(:disabled) {
  color: var(--text);
  border-color: var(--line-strong);
}
.pick-tile.active {
  color: var(--text);
  border-color: var(--info, var(--line-strong));
  background: var(--active);
}
.tile-icon {
  width: 15px;
  height: 15px;
}
.emoji-tile {
  font-size: 15px;
}
.emoji-section {
  display: grid;
  gap: var(--sp-2);
}
.custom-emoji {
  max-width: 180px;
}
.image-actions {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  flex-wrap: wrap;
}
.hint {
  color: var(--faint);
  font-size: var(--fs-2xs);
}
</style>
