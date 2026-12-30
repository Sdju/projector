import { closeSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dataDir, openLog, serverLogPath } from "@ai-projector/core/modules/app-paths/index.ts";
import { os } from "@ai-projector/core/modules/os/index.ts";
import { isServerMode } from "@ai-projector/core/modules/server-mode/index.ts";
import { HttpError } from "../../../modules/http/index.ts";
import { isLocalRequest } from "../../../modules/access/index.ts";
import { defineRoute } from "../../../modules/api-route/index.ts";
import { readBody } from "../../../modules/transport/index.ts";
import { readHotState, setHotState } from "../../../modules/hot-state/index.ts";

/**
 * Сборка и перезапуск выполняются отдельным процессом CLI: он переживает остановку
 * этого сервера. Ответ уходит сразу, страница ждёт нового pid через /api/health.
 */
export const routes = [
  defineRoute({
    method: "POST",
    path: "/api/app/mode",
    status: 202,
    handler: async ({ req }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Переключение доступно только с локальной машины");
      const { mode } = (await readBody(req)) as { mode?: unknown };
      if (!isServerMode(mode)) throw new HttpError(400, "Режим: dev или prod");
      if (readHotState<boolean>("projectorModeSwitch"))
        throw new HttpError(409, "Переключение режима уже выполняется");
      setHotState("projectorModeSwitch", true);
      mkdirSync(dataDir(), { recursive: true });
      const log = openLog(serverLogPath(), { rotate: false });
      try {
        const child = os.tools.spawnProcess({
          command: process.execPath,
          args: [
            fileURLToPath(new URL("../../../../cli/app/launch.ts", import.meta.url)),
            "mode",
            mode,
          ],
          detached: true,
          stdio: ["ignore", log, log],
        });
        child.once("exit", (code) => {
          // Успешное переключение останавливает этот процесс; флаг нужен только при отказе.
          setHotState("projectorModeSwitch", false);
          if (code) console.error(`projector mode ${mode} завершился (${code})`);
        });
        child.unref();
      } catch (error) {
        setHotState("projectorModeSwitch", false);
        throw error;
      } finally {
        closeSync(log);
      }
      return { ok: true };
    },
  }),
];
