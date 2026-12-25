import { defineWidget } from "../../widget-catalog/index.ts";

export const safeSecretShowWidget = defineWidget({
  name: "SafeSecretShow",
  group: "data",
  summary: "displays secret from a shell script to the user without exposing it to chat or agent",
  props: {
    script: {
      type: "string",
      description: "shell command whose stdout is the secret (runs on user machine)",
      required: true,
    },
    label: { type: "string", description: "panel title" },
    comment: { type: "string", description: "note for the user" },
  },
  special: true,
  notes: [
    "Runs only on explicit click; stdout is shown in the browser only and never enters chat history or model context.",
  ],
  example:
    '<SafeSecretShow script="cat ~/.ssh/id_ed25519" label="SSH private key" comment="Copy the key into your service." />',
});
