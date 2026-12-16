export interface BranchBarBranch {
  name: string;
  kind: "local" | "remote";
  current?: boolean;
  upstream?: string;
  gone?: boolean;
  ahead?: number;
  behind?: number;
}

export interface BranchGroup<T extends BranchBarBranch = BranchBarBranch> {
  label: string;
  rows: T[];
}

export function visibleBranchGroups<T extends BranchBarBranch>(
  branches: readonly T[],
  filter: string,
): BranchGroup<T>[] {
  const text = filter.trim().toLowerCase();
  const rows = branches.filter((branch) => branch.name.toLowerCase().includes(text));
  return [
    { label: "Локальные", rows: rows.filter((branch) => branch.kind === "local") },
    { label: "Удалённые", rows: rows.filter((branch) => branch.kind === "remote") },
  ].filter((group) => group.rows.length);
}

export function branchCreateCandidate(
  branches: readonly BranchBarBranch[],
  filter: string,
): string {
  const name = filter.trim();
  if (!name || /\s/.test(name)) return "";
  if (branches.some((branch) => branch.kind === "local" && branch.name === name)) return "";
  return name;
}

export function branchSyncText(branch: Pick<BranchBarBranch, "ahead" | "behind">): string {
  return [branch.ahead ? `↑${branch.ahead}` : "", branch.behind ? `↓${branch.behind}` : ""]
    .filter(Boolean)
    .join(" ");
}

export interface PrimaryBranchAction {
  action: "pull" | "push";
  icon: "cloud-upload" | "arrow-down" | "arrow-up";
  count: number;
  title: string;
}

/** Одна явная кнопка для того, что сейчас важнее; остальные действия — в меню. */
export function primaryBranchAction(
  branch: BranchBarBranch | undefined,
  canSync: boolean,
): PrimaryBranchAction | undefined {
  if (!canSync || !branch) return undefined;
  if (!branch.upstream || branch.gone)
    return {
      action: "push",
      icon: "cloud-upload",
      count: 0,
      title: branch.gone
        ? "Upstream удалён: опубликовать ветку заново"
        : `Опубликовать ветку ${branch.name}`,
    };
  // Разошедшиеся ветки требуют выбора: один клик не должен молча сливать или форсировать push.
  if ((branch.ahead ?? 0) > 0 && (branch.behind ?? 0) > 0) return undefined;
  if ((branch.behind ?? 0) > 0)
    return {
      action: "pull",
      icon: "arrow-down",
      count: branch.behind ?? 0,
      title: `Стянуть изменения: ↓${branch.behind}`,
    };
  if ((branch.ahead ?? 0) > 0)
    return {
      action: "push",
      icon: "arrow-up",
      count: branch.ahead ?? 0,
      title: `Отправить коммиты: ↑${branch.ahead}`,
    };
  return undefined;
}
