export interface Tree {
  id: string;
  branch: string;
  path: string;
  external?: string;
  prunable?: boolean;
  linked?: { kind: "chat" | "job"; id: string; title: string }[];
  adoptTarget?: string;
  restore?: boolean;
  attach?: boolean;
  target?: string;
  head?: string;
  issue?: string;
  busy?: boolean;
  dirty?: boolean;
  ignored?: boolean;
  pinned?: boolean;
  managed?: boolean;
  clean?: boolean;
  remove?: boolean;
  release?: boolean;
  ahead?: number | null;
}
export const keyOf = (row: Tree) => row.id || row.path;
export const folderName = (row: Tree) => row.path.split(/[\\/]/).filter(Boolean).at(-1);
export function label(r: Tree) {
  return (
    r.external ||
    r.issue ||
    (r.busy
      ? "В работе"
      : r.pinned
        ? "Закреплено"
        : r.clean
          ? "Можно очистить"
          : !r.path
            ? "Ветка без папки"
            : !r.linked?.length
              ? "Без владельца"
              : "На проверке")
  );
}
