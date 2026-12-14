import { afterEach, expect, test } from "vite-plus/test";
import { registerClientAgent } from "../modules/agents-integration/catalog/index.ts";
import { usageBarItems } from "../modules/agents-integration/status-bar/usage-items.ts";
import { runtimeAgents } from "../modules/plugin-runtime/index.ts";

afterEach(() => {
  runtimeAgents.value = [];
});

test("the shared limits indicator offers a right-click refresh, a custom plugin UI keeps its own menu", () => {
  registerClientAgent({
    backend: "shared-usage-test",
    program: "shared-usage",
    title: "Shared",
    icon: "terminal",
    usageUrl: "/api/agent/usage/shared-usage-test",
  });
  registerClientAgent({
    backend: "custom-usage-test",
    program: "custom-usage",
    title: "Custom",
    icon: "terminal",
    usage: () => null,
    usageUrl: "/api/agent/usage/custom-usage-test",
    usageProps: {
      windows: [
        {
          name: "auto",
          label: "Модели Grok",
          shortLabel: "мес",
          group: "Модели Grok",
          groupShort: "Grok",
        },
        {
          name: "api",
          label: "Другие модели",
          shortLabel: "мес",
          group: "Другие модели",
          groupShort: "Другие",
        },
      ],
    },
  });

  const items = usageBarItems();
  const shared = items.find((item) => item.id === "usage:shared-usage-test");
  expect(shared?.menu?.[0]).toMatchObject({
    label: "Обновить лимиты Shared сейчас",
    icon: "refresh-cw",
  });
  expect(shared?.menu?.map((item) => item.label)).toContain("Форсировать Shared");
  const custom = items.find((item) => item.id === "usage:custom-usage-test");
  expect(custom?.menu?.map((item) => item.label)).toEqual([
    "Форсировать Grok",
    "Форсировать Другие",
  ]);
});

test("a custom runtime indicator keeps the grouped quota actions", () => {
  registerClientAgent({
    backend: "runtime-usage-test",
    program: "runtime-usage",
    title: "Runtime",
    icon: "terminal",
    usageUrl: "/api/agent/usage/runtime-usage-test",
    usageProps: {
      windows: [
        { name: "auto", group: "Модели Grok", groupShort: "Grok" },
        { name: "api", group: "Другие модели", groupShort: "Другие" },
      ],
    },
  });
  runtimeAgents.value = [
    {
      instance: 1,
      key: "runtime-test",
      packageName: "runtime-test",
      id: "runtime-usage-test",
      mountUsage: () => () => {},
      assetUrl: (path) => path,
    },
  ];

  const item = usageBarItems().find((entry) => entry.id === "usage:runtime-usage-test");
  expect(item?.menu?.map((entry) => entry.label)).toEqual([
    "Форсировать Grok",
    "Форсировать Другие",
  ]);
});
