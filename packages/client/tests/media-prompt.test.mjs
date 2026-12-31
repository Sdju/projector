import { expect, test } from "vite-plus/test";
import { extractMediaPrompt } from "../modules/media/lib/prompt.ts";

test("extracts multiple attached and file images while keeping clean prompt text", () => {
  const result = extractMediaPrompt(
    "[a.png] смешай с @assets/b.jpg и @README.md [a.png]",
    [
      { type: "image", id: "aaaaaaaaaaaaaaaa", name: "a.png", mime: "image/png" },
      { type: "text", text: " смешай с " },
      { type: "file", path: "assets/b.jpg" },
      { type: "text", text: " и " },
      { type: "file", path: "README.md" },
      { type: "text", text: " " },
      { type: "image", id: "aaaaaaaaaaaaaaaa", name: "a.png", mime: "image/png" },
      { type: "text", text: " " },
      { type: "file", path: "/tmp/c.webp" },
    ],
    { projectId: "proj-1", includeImages: true },
  );

  expect(result).toStrictEqual({
    text: "смешай с и @README.md",
    images: [
      { attachmentId: "aaaaaaaaaaaaaaaa", mime: "image/png" },
      { path: "assets/b.jpg", projectId: "proj-1" },
      { path: "/tmp/c.webp" },
    ],
  });
});

test("omits image chips for text-only capabilities and handles empty parts fallback", () => {
  expect(
    extractMediaPrompt(
      "[a.png] привет мир",
      [
        { type: "image", id: "aaaaaaaaaaaaaaaa", name: "a.png", mime: "image/png" },
        { type: "text", text: " привет мир" },
      ],
      { includeImages: false },
    ),
  ).toStrictEqual({ text: "привет мир", images: [] });

  expect(
    extractMediaPrompt(
      "[a.png]",
      [{ type: "image", id: "aaaaaaaaaaaaaaaa", name: "a.png", mime: "image/png" }],
      { includeImages: true },
    ),
  ).toStrictEqual({
    text: "",
    images: [{ attachmentId: "aaaaaaaaaaaaaaaa", mime: "image/png" }],
  });

  expect(extractMediaPrompt("  кот в космосе  ", [], { includeImages: true })).toStrictEqual({
    text: "кот в космосе",
    images: [],
  });
});
