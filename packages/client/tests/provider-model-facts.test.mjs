import { expect, test } from "vite-plus/test";
import {
  compareModelRows,
  effectiveContextLabel,
  effectivePriceLabel,
  hasCustomOverrides,
  isFreeModel,
  matchesModelFilter,
  modelFacts,
} from "../modules/provider/model/model-facts.ts";

function makeRow(overrides = {}) {
  const info = overrides.info;
  return {
    id: overrides.id ?? "openai/gpt-4o",
    alias: overrides.alias ?? overrides.id ?? "openai/gpt-4o",
    on: overrides.on ?? true,
    ...overrides,
    facts: modelFacts(info),
  };
}

test("matchesModelFilter filters by query, chatOnly, capabilities, and freeOnly", () => {
  const chatReasoning = makeRow({
    id: "deepseek/deepseek-r1",
    info: {
      id: "deepseek/deepseek-r1",
      kind: "chat",
      description: "Reasoning model",
      capabilities: ["reasoning", "tools"],
      price: { input: 0, output: 0 },
    },
  });
  const imageGen = makeRow({
    id: "openai/dall-e-3",
    info: {
      id: "openai/dall-e-3",
      kind: "image",
      price: { input: 4, output: 8 },
    },
  });

  expect(
    matchesModelFilter(chatReasoning, {
      query: "reasoning",
      chatOnly: true,
      capabilities: ["reasoning"],
      freeOnly: true,
    }),
  ).toBe(true);

  expect(
    matchesModelFilter(chatReasoning, {
      query: "",
      chatOnly: true,
      capabilities: ["vision"],
      freeOnly: false,
    }),
  ).toBe(false);

  expect(
    matchesModelFilter(imageGen, {
      query: "",
      chatOnly: true,
      capabilities: [],
      freeOnly: false,
    }),
  ).toBe(false);

  expect(isFreeModel(chatReasoning)).toBe(true);
  expect(isFreeModel(imageGen)).toBe(false);
});

test("compareModelRows sorts by price-asc, context-desc, and name", () => {
  const cheap = makeRow({
    id: "b-cheap",
    info: { id: "b-cheap", contextTokens: 128_000, price: { input: 0.1, output: 0.3 } },
  });
  const expensive = makeRow({
    id: "a-expensive",
    info: { id: "a-expensive", contextTokens: 1_000_000, price: { input: 5, output: 15 } },
  });
  const unknown = makeRow({ id: "c-unknown" });

  expect(
    [expensive, unknown, cheap]
      .sort((l, r) => compareModelRows(l, r, "price-asc"))
      .map((r) => r.id),
  ).toEqual(["b-cheap", "a-expensive", "c-unknown"]);

  expect(
    [cheap, unknown, expensive]
      .sort((l, r) => compareModelRows(l, r, "context-desc"))
      .map((r) => r.id),
  ).toEqual(["a-expensive", "b-cheap", "c-unknown"]);

  expect(
    [unknown, cheap, expensive].sort((l, r) => compareModelRows(l, r, "name")).map((r) => r.id),
  ).toEqual(["a-expensive", "b-cheap", "c-unknown"]);
});

test("hasCustomOverrides and effective labels reflect manual overrides over catalog", () => {
  const info = {
    id: "anthropic/claude-sonnet-4.5",
    contextTokens: 200_000,
    price: { input: 3, output: 15 },
    currency: "USD",
  };
  const base = makeRow({
    id: info.id,
    contextTokens: 200_000,
    price: { input: 3, output: 15 },
    info,
  });
  expect(hasCustomOverrides(base)).toBe(false);
  expect(effectiveContextLabel(base)).toBeTruthy();
  expect(effectivePriceLabel(base)).toBeTruthy();

  const renamed = makeRow({ ...base, alias: "sonnet" });
  expect(hasCustomOverrides(renamed)).toBe(true);

  const noThinking = makeRow({ ...base, thinking: false });
  expect(hasCustomOverrides(noThinking)).toBe(true);
});
