import { defineRoute } from "../../modules/api-route/index.ts";
import { repairForm } from "../../modules/agents/projector/index.ts";
import { asString } from "../../modules/transport/index.ts";

/** One asynchronous Form Doctor turn: the page validates the result and may ask again. */
export const routes = [
  defineRoute({
    method: "POST",
    path: "/api/agent/form-repair",
    access: "write",
    denied: "Восстановление формы доступно только со страницы Projector",
    body: true,
    handler: async ({ body, signal }) => {
      const form = asString(body.form);
      const error = asString(body.error);
      if (!form.trim()) throw new Error("Не передана форма для восстановления");
      const selection =
        body.selection && typeof body.selection === "object" && !Array.isArray(body.selection)
          ? Object.fromEntries(
              Object.entries(body.selection)
                .filter(([, value]) => typeof value === "string")
                .slice(0, 20),
            )
          : undefined;
      const repaired = await repairForm({
        form,
        error,
        original: asString(body.original) || undefined,
        originalError: asString(body.originalError) || undefined,
        previous: asString(body.previous) || undefined,
        attempt: typeof body.attempt === "number" ? body.attempt : undefined,
        limit: typeof body.limit === "number" ? body.limit : undefined,
        history: asString(body.history),
        selection,
        signal,
      });
      return { form: repaired };
    },
  }),
];
