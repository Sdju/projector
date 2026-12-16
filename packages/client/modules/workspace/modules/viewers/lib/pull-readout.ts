import type {
  PullRequestDetail,
  PullRequestFile,
  PullRequestReview,
} from "@ai-projector/core/modules/workspace/index.ts";
import { readoutLines } from "../../../../../common/utilities/tab-readout.ts";
import {
  mergeStatusLabel,
  PIPELINE_STATUS_LABEL,
} from "@ai-projector/core/modules/workspace/index.ts";

export const REVIEW_LABEL: Record<PullRequestReview["state"], string> = {
  approved: "одобрил",
  changes_requested: "запросил изменения",
  commented: "прокомментировал",
  dismissed: "ревью отклонено",
  pending: "черновик ревью",
};

export const FILE_MARK: Record<PullRequestFile["status"], string> = {
  added: "A",
  removed: "D",
  modified: "M",
  renamed: "R",
  copied: "C",
  changed: "M",
  unchanged: "·",
};

export const filePath = (file: PullRequestFile) =>
  file.previousPath ? `${file.previousPath} → ${file.path}` : file.path;

export interface PullReadoutInput {
  short: string;
  number: number;
  error: string;
  detail: PullRequestDetail | undefined;
  stateLabel: string;
  mergeStatus: string;
  reviewers: { author: { login: string }; approved: boolean }[];
}

/** Что штатный агент видит во вкладке pull request: состояние, ветки, статистика, ревью и файлы. */
export function pullReadout({
  short,
  number,
  error,
  detail,
  stateLabel,
  mergeStatus,
  reviewers,
}: PullReadoutInput) {
  const note = `${short} #${detail?.pull.number ?? number}`;
  if (error) return { note, text: `Ошибка: ${error}` };
  if (!detail) return { note, text: "Загрузка…" };
  const pull = detail.pull;
  const body = pull.body.length > 4000 ? `${pull.body.slice(0, 4000)}…` : pull.body;
  const reviews = detail.reviews.map(
    (review) => `${REVIEW_LABEL[review.state]}: ${review.author.login}`,
  );
  const files = detail.files.map((file) => `${FILE_MARK[file.status]} ${filePath(file)}`);
  const shown = files.slice(0, 100);
  const discussions = (detail.discussions ?? []).map((item) => {
    const first = item.notes[0];
    const line = first?.position?.line ?? first?.position?.oldLine;
    const pos = first?.position ? ` [${first.position.path}${line ? `:${line}` : ""}]` : "";
    const status = item.resolvable ? (item.resolved ? "решено" : "не решено") : "комментарий";
    const author = first?.author.login ? `@${first.author.login}` : "";
    const preview = (first?.body ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    return `- [${item.id}] (${status}, сообщений: ${item.notes.length})${pos} ${author}: ${preview}`;
  });
  const shownDiscussions = discussions.slice(0, 50);
  return {
    note,
    text: readoutLines(
      `Состояние: ${stateLabel}`,
      `${pull.title} (#${pull.number})`,
      `Автор: ${pull.author.login}, создано ${pull.createdAt}`,
      `Ветки: ${pull.head} → ${pull.base}`,
      mergeStatus ? `Готовность: ${mergeStatusLabel(mergeStatus)}` : "",
      detail.diffRefs
        ? `Diff: ${detail.diffRefs.baseSha.slice(0, 7)}..${detail.diffRefs.headSha.slice(0, 7)}`
        : "Diff ещё не подготовлен",
      `Коммитов: ${detail.commits}, файлов: ${detail.changedFiles}, +${detail.additions} −${detail.deletions}`,
      detail.pipeline
        ? `Pipeline: #${detail.pipeline.id} ${PIPELINE_STATUS_LABEL[detail.pipeline.status]}`
        : "",
      reviewers.length
        ? `Ревьюеры: ${reviewers
            .map((reviewer) => `${reviewer.author.login}${reviewer.approved ? " (одобрил)" : ""}`)
            .join(", ")}`
        : "",
      pull.labels.length
        ? `Метки: ${pull.labels.map((label) => label.name).join(", ")}`
        : "Метки: нет",
      `Комментариев: ${detail.comments.length}`,
      detail.discussions?.some((item) => item.resolvable)
        ? `Обсуждений нерешённых: ${detail.discussions.filter((item) => item.resolvable && !item.resolved).length} из ${detail.discussions.filter((item) => item.resolvable).length}`
        : "",
      discussions.length
        ? `Обсуждения (${discussions.length}):\n${shownDiscussions.join("\n")}${
            discussions.length > shownDiscussions.length
              ? `\n… ещё ${discussions.length - shownDiscussions.length}`
              : ""
          }`
        : "",
      reviews.length ? `Ревью (${reviews.length}):\n${reviews.join("\n")}` : "Ревью: нет",
      files.length
        ? `Файлы (${files.length}):\n${shown.join("\n")}${
            files.length > shown.length ? `\n… ещё ${files.length - shown.length}` : ""
          }`
        : "Файлы: нет",
      detail.filesTruncated
        ? `Файлы показаны не все (${detail.files.length} из ${detail.changedFiles}${detail.changedFilesCapped ? "+" : ""}).`
        : "",
      detail.commentsTruncated ? "Комментарии показаны не все." : "",
      body,
    ),
  };
}
