import { describe, expect, it } from "vite-plus/test";
import { parsePresetForm } from "../modules/agent-presets/lib/form-markup.ts";
import { serializePresetForm } from "../modules/agent-presets/lib/form-serialize.ts";

describe("preset form visual markup parser & serializer", () => {
  it("parses a minified IntelligentForm with radio, checks, text and textarea fields", () => {
    const raw = `<IntelligentForm summary="Обновление из git" submit="Обновить и разобрать конфликты"><Field name="branch" label="Ветка" placeholder="пусто – текущая" hint="Что подтягивать: ветка origin или удалённый репозиторий" /><Field type="radio" name="strategy" label="Как объединять" :options="['merge','rebase']" :initial="'merge'" hint="rebase переписывает локальные коммиты" /><Field type="radio" name="local" label="Локальные изменения" :options="['stash и вернуть','отдельный коммит','решать по ходу']" :initial="'stash и вернуть'" /><Field type="checks" name="after" label="Проверки после конфликтов" :options="['точечные проверки','полный gate','ничего не запускать']" :initial="['точечные проверки']" /><Field type="textarea" name="comment" label="Комментарий" rows="3" placeholder="Важные локальные правки, спорные файлы, что нельзя трогать" /></IntelligentForm>`;

    const parsed = parsePresetForm(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.model.tag).toBe("IntelligentForm");
    expect(parsed.model.summary).toBe("Обновление из git");
    expect(parsed.model.submit).toBe("Обновить и разобрать конфликты");
    expect(parsed.model.fields).toHaveLength(5);
    expect(parsed.model.fields[0]).toMatchObject({
      type: "text",
      name: "branch",
      label: "Ветка",
      placeholder: "пусто – текущая",
    });
    expect(parsed.model.fields[1]).toMatchObject({
      type: "radio",
      name: "strategy",
      options: ["merge", "rebase"],
      initial: "merge",
    });
    expect(parsed.model.fields[3]).toMatchObject({
      type: "checks",
      name: "after",
      options: ["точечные проверки", "полный gate", "ничего не запускать"],
      initial: ["точечные проверки"],
    });
    expect(parsed.model.fields[4]).toMatchObject({
      type: "textarea",
      name: "comment",
      rows: 3,
    });

    // Round-trip produces clean multi-line markup that parses identically.
    const serialized = serializePresetForm(parsed.model);
    expect(serialized.split("\n").length).toBe(7);
    const reparsed = parsePresetForm(serialized);
    expect(reparsed.ok).toBe(true);
    if (!reparsed.ok) return;
    expect(reparsed.model.fields.map(({ id: _id, ...rest }) => rest)).toEqual(
      parsed.model.fields.map(({ id: _id, ...rest }) => rest),
    );
  });

  it("falls back to code mode when markup contains a script or custom elements", () => {
    const withScript = `<Form><script>const x = ref(1); return { x };</script><Field name="a" /></Form>`;
    expect(parsePresetForm(withScript).ok).toBe(false);

    const withCard = `<IntelligentForm><Card title="X"><Field name="a" /></Card></IntelligentForm>`;
    expect(parsePresetForm(withCard).ok).toBe(false);
  });
});
