<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import {
  CHATGPT_BASE_URL,
  CHATGPT_USAGE_URL,
} from "@ai-projector/core/modules/providers/chatgpt/index.ts";
import UiButton from "../../../../common/ui/UiButton.vue";
import UiControl from "../../../../common/ui/UiControl.vue";
import UiHint from "../../../../common/ui/UiHint.vue";
import UiInline from "../../../../common/ui/UiInline.vue";
import UiMessage from "../../../../common/ui/UiMessage.vue";
import UiStack from "../../../../common/ui/UiStack.vue";
import { useCommandScope } from "../../../../common/utilities/commands.ts";
import type { OpenAIProviderPublic } from "../../../provider/index.ts";
import { useProviders } from "../../../provider/index.ts";
import {
  cancelChatgptLogin,
  loadChatgptPersonalAccess,
  logoutChatgpt,
  pollChatgptLogin,
  setChatgptBackgroundAllowed,
  setChatgptPersonalAccess,
  startChatgptLogin,
  type ChatgptPersonalAccess,
} from "../api.ts";

const props = defineProps<{ provider: OpenAIProviderPublic }>();
const { load, patchProvider, save, error: storeError } = useProviders();

const busy = ref(false);
const error = ref("");
const message = ref("");
interface LoginAttempt {
  providerId: string;
  popup: Window;
  id?: string;
  timer?: ReturnType<typeof setTimeout>;
}

const attempt = shallowRef<LoginAttempt>();
const waiting = computed(() => !!attempt.value);
const settingBackground = ref(false);
const personalAccess = shallowRef<ChatgptPersonalAccess | null>(null);
const accessBusy = ref(false);
const accessError = ref("");
const accessLoad = new AbortController();

async function refreshAccess(): Promise<void> {
  try {
    personalAccess.value = await loadChatgptPersonalAccess(accessLoad.signal);
    accessError.value = "";
  } catch (cause) {
    if (!accessLoad.signal.aborted)
      accessError.value =
        cause instanceof Error ? cause.message : "Не удалось загрузить личный доступ";
  }
}

async function changePersonalAccess(
  input: HTMLInputElement,
  channel: "lan" | "hub",
): Promise<void> {
  const state = personalAccess.value;
  if (!state || accessBusy.value || (channel === "hub" && !state.activeHub)) return;
  const allowed = input.checked;
  input.checked = state[channel];
  accessBusy.value = true;
  accessError.value = "";
  try {
    personalAccess.value = await setChatgptPersonalAccess(channel, allowed, state.activeHub);
  } catch (cause) {
    await refreshAccess();
    accessError.value =
      cause instanceof Error ? cause.message : "Не удалось сохранить личный доступ";
  } finally {
    accessBusy.value = false;
  }
}

onMounted(refreshAccess);
onBeforeUnmount(() => accessLoad.abort());

async function changeBackground(allowed: boolean): Promise<void> {
  if (settingBackground.value || busy.value || !props.provider.hasApiKey) return;
  const id = props.provider.id;
  const previous = props.provider.backgroundAllowed === true;
  settingBackground.value = true;
  error.value = "";
  patchProvider(id, { backgroundAllowed: allowed });
  try {
    await setChatgptBackgroundAllowed(id, allowed);
  } catch (cause) {
    patchProvider(id, { backgroundAllowed: previous });
    if (props.provider.id === id)
      error.value = cause instanceof Error ? cause.message : "Не удалось сохранить разрешение";
  } finally {
    settingBackground.value = false;
  }
}

function stop(attempted: LoginAttempt, closePopup: boolean): void {
  clearTimeout(attempted.timer);
  if (closePopup) attempted.popup.close();
  if (attempt.value !== attempted) return;
  attempt.value = undefined;
  busy.value = false;
}

async function wait(attempted: LoginAttempt): Promise<void> {
  if (!attempted.id || attempt.value !== attempted) return;
  try {
    const result = await pollChatgptLogin(attempted.id);
    if (attempt.value !== attempted) return;
    if (result.status === "pending") {
      attempted.timer = setTimeout(() => void wait(attempted), 1_500);
      return;
    }
    if (result.status === "error") throw new Error(result.error ?? "Не удалось войти");
    await load();
    if (attempt.value !== attempted) return;
    message.value =
      "Projector подключён к вашему плану ChatGPT. Управлять лимитами можно в ChatGPT.";
    error.value = "";
    stop(attempted, false);
  } catch (cause) {
    if (attempt.value !== attempted) return;
    error.value = cause instanceof Error ? cause.message : "Не удалось проверить вход";
    stop(attempted, false);
  }
}

async function login(): Promise<void> {
  if (busy.value || settingBackground.value) return;
  error.value = "";
  message.value = "";
  const popup = window.open("about:blank", "_blank");
  if (!popup) {
    error.value = "Браузер заблокировал окно входа. Разрешите всплывающие окна и повторите";
    return;
  }
  popup.opener = null;
  attempt.value = { providerId: props.provider.id, popup };
  const attempted = attempt.value;
  busy.value = true;
  try {
    await save();
    if (attempt.value !== attempted) return;
    if (storeError.value) throw new Error(storeError.value);
    const start = await startChatgptLogin(attempted.providerId);
    if (attempt.value !== attempted) {
      await cancelChatgptLogin(start.id);
      return;
    }
    attempted.id = start.id;
    popup.location.replace(start.url);
    attempted.timer = setTimeout(() => void wait(attempted), 1_500);
  } catch (cause) {
    if (attempt.value !== attempted) return;
    stop(attempted, true);
    if (attempted.id) void cancelChatgptLogin(attempted.id).catch(() => undefined);
    error.value = cause instanceof Error ? cause.message : "Не удалось начать вход";
  }
}

async function cancel(): Promise<void> {
  const attempted = attempt.value;
  if (!attempted) return;
  try {
    if (attempted.id) await cancelChatgptLogin(attempted.id);
    stop(attempted, true);
  } catch (cause) {
    if (attempt.value === attempted)
      error.value = cause instanceof Error ? cause.message : "Не удалось отменить вход";
  }
}

function disposeAttempt(): void {
  const attempted = attempt.value;
  if (!attempted) return;
  stop(attempted, true);
  if (attempted.id) void cancelChatgptLogin(attempted.id).catch(() => undefined);
}

async function logout(): Promise<void> {
  if (busy.value || settingBackground.value) return;
  busy.value = true;
  error.value = "";
  message.value = "";
  try {
    const { revoked } = await logoutChatgpt(props.provider.id);
    await load();
    message.value = revoked
      ? "Вы вышли из ChatGPT на этой машине"
      : "Вы вышли на этой машине. OpenAI не подтвердил отзыв сессии. Её можно отключить в настройках ChatGPT.";
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Не удалось выйти";
  } finally {
    busy.value = false;
  }
}

onBeforeUnmount(disposeAttempt);
watch(
  () => props.provider.id,
  () => {
    disposeAttempt();
    error.value = "";
    message.value = "";
  },
);

const commands = useCommandScope("provider-chatgpt", () => ({
  surface: "settings",
  provider: props.provider.id,
}));
commands.scope.registerCommand({
  id: "ide.providers.chatgpt.personalAccess.set",
  title: "Подтвердить личный доступ к подписке ChatGPT",
  description:
    "Меняет подтверждение, что подключение по LAN или через активный Hub использует только владелец подписки.",
  palette: false,
  enabled: () => !!personalAccess.value && !accessBusy.value,
  run: (event) => {
    if (!(event instanceof Event && event.isTrusted && event.target instanceof HTMLInputElement))
      throw new Error("Измените подтверждение флажком в настройках провайдера");
    const channel = event.target.name;
    if (channel === "lan" || channel === "hub") return changePersonalAccess(event.target, channel);
  },
});
commands.scope.registerCommand({
  id: "ide.providers.chatgpt.background.set",
  title: "Разрешить фоновые запросы по плану ChatGPT",
  description:
    "Меняет согласие на расход плана ChatGPT автоматическим ремонтом ответов и форм, обновлениями Lens, Judge и автосжатием истории.",
  palette: false,
  enabled: () => props.provider.hasApiKey && !busy.value && !settingBackground.value,
  run: (event) => {
    if (!(event instanceof Event && event.isTrusted && event.target instanceof HTMLInputElement))
      throw new Error("Измените согласие флажком в настройках провайдера");
    return changeBackground(event.target.checked);
  },
});
commands.scope.registerCommand({
  id: "ide.providers.chatgpt.login",
  title: "Войти с ChatGPT",
  description:
    "Открывает браузер для входа в ChatGPT и разрешения использовать план в Projector. Токен хранится локально в системном хранилище секретов, вход доступен только с этой машины.",
  enabled: () => !busy.value && !settingBackground.value,
  run: () => login(),
});
commands.scope.registerCommand({
  id: "ide.providers.chatgpt.logout",
  title: "Выйти из ChatGPT",
  description: "Отзывает токен и забывает его; провайдер и модели остаются в настройках.",
  enabled: () => !busy.value && !settingBackground.value && props.provider.hasApiKey,
  run: () => logout(),
});
commands.scope.registerCommand({
  id: "ide.providers.chatgpt.cancel",
  title: "Отменить вход ChatGPT",
  description: "Закрывает ожидание входа и освобождает локальный порт обратного вызова.",
  enabled: () => waiting.value,
  run: () => cancel(),
});
</script>

<template>
  <UiStack class="details" :gap="2">
    <UiInline wrap :gap="2">
      <span class="kicker">план ChatGPT</span>
      <strong>{{ props.provider.hasApiKey ? "подключён" : "не подключён" }}</strong>
      <span v-if="props.provider.account">{{ props.provider.account }}</span>
      <code>{{ CHATGPT_BASE_URL }}</code>
    </UiInline>
    <UiMessage v-if="error" tone="danger" size="xs" flush role="alert">{{ error }}</UiMessage>
    <UiMessage v-else-if="message" size="xs" flush>{{ message }}</UiMessage>
    <UiHint>
      При входе Projector получает подтверждённый идентификатор и email аккаунта от OpenAI. Они
      хранятся в системном хранилище вместе с токенами. После выхода остаётся привязка для
      повторного входа. Удаление провайдера удаляет эту привязку. Чтобы ответить, OpenAI получает
      сообщения и необходимый контекст чата, включая вложения и результаты инструментов, когда они
      используются.
    </UiHint>
    <UiInline v-if="waiting" wrap :gap="2">
      <span>Ожидаем вход в браузере…</span>
      <UiButton
        appearance="quiet"
        tone="muted"
        shape="chip"
        @click="commands.run('ide.providers.chatgpt.cancel')"
      >
        отменить
      </UiButton>
    </UiInline>
    <UiInline v-else wrap :gap="2">
      <UiButton
        appearance="solid"
        :disabled="busy || settingBackground"
        @click="commands.run('ide.providers.chatgpt.login')"
      >
        Продолжить с ChatGPT
      </UiButton>
      <UiButton
        v-if="props.provider.hasApiKey"
        appearance="outline"
        tone="muted"
        shape="chip"
        :disabled="busy || settingBackground"
        @click="commands.run('ide.providers.chatgpt.logout')"
      >
        выйти
      </UiButton>
    </UiInline>
    <label v-if="props.provider.hasApiKey" class="background-choice">
      <UiControl
        type="checkbox"
        :model-value="props.provider.backgroundAllowed === true"
        :disabled="busy || settingBackground"
        @change="commands.run('ide.providers.chatgpt.background.set', $event)"
      />
      <span>
        Разрешаю фоновые запросы по моему плану ChatGPT. Остаток лимита или разрешённые кредиты
        могут расходоваться на ремонт ответов и форм, обновления Lens, проверки Judge и автосжатие
        истории.
      </span>
    </label>
    <UiStack v-if="personalAccess" :gap="2">
      <strong>Личный доступ к подписке</strong>
      <UiHint>
        Включайте только для подключений, доступных вам одному. Устанавливая флажок, вы обязуетесь
        не предоставлять другим пользователям доступ к своей подписке. Нарушение условий может
        привести к блокировке со стороны провайдера.
      </UiHint>
      <label class="background-choice">
        <UiControl
          name="lan"
          type="checkbox"
          :model-value="personalAccess.lan"
          :disabled="accessBusy"
          @change="commands.run('ide.providers.chatgpt.personalAccess.set', $event)"
        />
        <span>Использую доступ по LAN только я</span>
      </label>
      <label v-if="personalAccess.activeHub" class="background-choice">
        <UiControl
          name="hub"
          type="checkbox"
          :model-value="personalAccess.hub"
          :disabled="accessBusy"
          @change="commands.run('ide.providers.chatgpt.personalAccess.set', $event)"
        />
        <span>Использую Hub {{ personalAccess.activeHub.url }} только я</span>
      </label>
    </UiStack>
    <UiMessage v-if="accessError" tone="danger" size="xs" flush role="alert">{{
      accessError
    }}</UiMessage>
    <UiHint>
      <a :href="CHATGPT_USAGE_URL" target="_blank" rel="noopener noreferrer"
        >Управлять расходом в ChatGPT</a
      >
    </UiHint>
  </UiStack>
</template>

<style scoped>
.details {
  padding-top: var(--sp-1);
}
.background-choice {
  display: flex;
  align-items: flex-start;
  gap: var(--sp-2);
}
.kicker {
  color: var(--muted);
  font-family: var(--mono);
  font-size: var(--fs-xs);
}
</style>
