import { gitlabProjectRoute } from "@ai-projector/core/modules/gitlab/index.ts";
import { formatProjectRef } from "@ai-projector/core/modules/project/index.ts";
import type { ClientGitHost } from "../../git-host-contract/index.ts";

export const gitlabClientGitHost: ClientGitHost = {
  id: "gitlab",
  prefix: "gl:/",
  title: "GitLab",
  noun: "проект",
  route: (ref) => {
    if (ref.kind !== "gitlab") throw new Error("Ссылка не относится к GitLab");
    return gitlabProjectRoute(ref.instance, ref.path);
  },
  suggestionsUrl: (path, complete) =>
    `/api/integrations/gitlab/browse/directories?${new URLSearchParams({ path, complete: String(complete) })}`,
  cloneCommandPrefix: "ide.gitlab.repository.clone",
  cloneScopePrefix: "gitlab-clone",
  cloneDialogCommand: "ide.gitlab.repository.clone.dialog",
  clone: {
    dialog: "Клонировать проект",
    dialogCommand: "Клонировать проект GitLab",
    dialogDescription:
      "Открывает выбор папки для клонирования текущего проекта GitLab и перехода в локальный проект.",
    cloneDescription:
      "Клонирует текущий проект GitLab в папку/<group>/<project>, добавляет в каталог и открывает /projects. Существующие папки не перезаписывает.",
    abortDescription:
      "Отменяет идущее клонирование: останавливает загрузку образа и git clone, удаляет временную папку. Проект не добавляется.",
    directoryDescription: "Открывает системный выбор папки для локальной копии проекта GitLab.",
    fallback: "Не удалось клонировать проект",
  },
  pathBar: {
    suggestionPath: (ref) => formatProjectRef(ref),
    canSuggest: (path) => path !== "gl:/",
    segmentTitle: (_ref, path) => `Проект GitLab ${path}`,
    listingTitle: () => "Проект GitLab",
    inputLabel: "Проект GitLab",
    editTitle: "Открыть проект GitLab",
  },
};
