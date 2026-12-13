import { expect, test } from "vite-plus/test";
import { registerClientAgent } from "../modules/agents-integration/catalog/index.ts";
import { usageBarItems } from "../modules/agents-integration/status-bar/usage-items.ts";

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
  });

  const items = usageBarItems();
  const shared = items.find((item) => item.id === "usage:shared-usage-test");
  expect(shared?.menu?.[0]).toMatchObject({
    label: "Обновить лимиты Shared сейчас",
    icon: "refresh-cw",
  });
  const custom = items.find((item) => item.id === "usage:custom-usage-test");
  expect(custom?.menu).toBeUndefined();
});
