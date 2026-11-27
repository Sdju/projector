export const listenerRole = {
  id: "listener",
  name: "Listener",
  description:
    "Слушает запись и превращает звук в текст. Контекст роли помогает с именами и терминами.",
  media: { capability: "speech.transcribe" },
} as const;
