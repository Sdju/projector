import { EditorState } from "@codemirror/state";
import { effectScope, ref } from "vue";
import { expect, test } from "vite-plus/test";
import { triggerAt, useComposerSuggestions } from "../modules/chat/lib/suggestions.ts";

test("completes nested slash command names with their namespace", () => {
  const state = EditorState.create({ doc: "/git:", selection: { anchor: 5 } });
  expect(triggerAt(state)).toMatchObject({ kind: "command", query: "git:" });
  const trigger = ref(triggerAt(state));
  const commands = ref([
    { name: "compact", description: "Сжать историю" },
    { name: "git:review", description: "Ревью ветки" },
    { name: "review", description: "Обычное ревью" },
  ]);
  const scope = effectScope();
  try {
    const { suggestions, refresh } = scope.run(() =>
      useComposerSuggestions({
        projectId: () => undefined,
        commands: () => commands.value,
        trigger,
        dismissed: ref(""),
      }),
    );
    refresh();
    expect(suggestions.value).toEqual([
      {
        key: "git:review",
        label: "/git:review",
        detail: "Ревью ветки",
        chip: { type: "command", name: "git:review" },
        icon: expect.stringContaining("<svg"),
      },
    ]);

    trigger.value = triggerAt(EditorState.create({ doc: "/review", selection: { anchor: 7 } }));
    refresh();
    expect(suggestions.value.map((item) => item.label)).toEqual(["/review", "/git:review"]);
  } finally {
    scope.stop();
  }
});
