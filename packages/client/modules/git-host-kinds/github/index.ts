import { githubProjectRoute } from "@ai-projector/core/modules/github/index.ts";
import type { ClientGitHost } from "../../git-host-contract/index.ts";

export const githubClientGitHost: ClientGitHost = {
  id: "github",
  prefix: "gh:/",
  title: "GitHub",
  noun: "репозиторий",
  route: (ref) => {
    if (ref.kind !== "github") throw new Error("Ссылка не относится к GitHub");
    return githubProjectRoute(ref.repository);
  },
  suggestionsUrl: (path, complete) =>
    `/api/integrations/github/browse/directories?${new URLSearchParams({ path, complete: String(complete) })}`,
  cloneCommandPrefix: "ide.github.repository.clone",
  cloneScopePrefix: "github-clone",
  cloneDialogCommand: "ide.github.repository.clone.dialog",
  clone: {
    dialog: "Клонировать репозиторий",
    dialogCommand: "Клонировать репозиторий GitHub",
    dialogDescription:
      "Открывает выбор папки для клонирования текущего репозитория и перехода в локальный проект.",
    cloneDescription:
      "Клонирует текущий репозиторий в папку/имя репозитория, добавляет в каталог и открывает /projects. Существующие папки не перезаписывает.",
    abortDescription:
      "Отменяет идущее клонирование: останавливает загрузку образа и git clone, удаляет временную папку. Проект не добавляется.",
    directoryDescription: "Открывает системный выбор папки для локальной копии репозитория.",
    fallback: "Не удалось клонировать репозиторий",
  },
  pathBar: {
    suggestionPath: (segment, project) => {
      const owner =
        (segment.kind === "github" ? segment.repository.split("/")[0] : "") ||
        (project.kind === "github" ? project.repository.split("/")[0] : "");
      return `gh:/${owner}`;
    },
    canSuggest: () => true,
    segmentTitle: (ref, _path, name) => {
      const owner = ref.kind === "github" ? ref.repository.split("/")[0] : "";
      return `Репозитории ${owner} (${name})`;
    },
    listingTitle: (ref) => {
      const owner = ref.kind === "github" ? ref.repository.split("/")[0] : "";
      return `Репозитории ${owner}`;
    },
    inputLabel: "Репозиторий GitHub",
    editTitle: "Открыть репозиторий",
  },
};
