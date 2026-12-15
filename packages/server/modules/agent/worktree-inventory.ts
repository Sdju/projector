import { readdir, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { historyDatabase } from "./history-store.ts";
import { listLiveRuns, readRun } from "./agent-runs.ts";
import { jobIds, loadJob } from "./jobs-store.ts";
import { live, isFinished } from "./jobs-live.ts";
import {
  BASE_REF,
  removeWorktree,
  worktreeCwd,
  branchOf,
  folderOf,
  git,
  rawGit,
  layout,
  projectWorktreeScope,
} from "./worktrees.ts";
import {
  rememberBase,
  registerCopy,
  copyRecords,
  pinCopy,
  forgetCopy,
} from "./worktree-registry.ts";

type Owner = { kind: "chat" | "job"; id: string; title: string };
async function ownership(project: string) {
  const owners = new Map<string, Owner[]>();
  const active = new Set<string>();
  const add = (id: string, owner: Owner) => owners.set(id, [...(owners.get(id) ?? []), owner]);
  const chats = historyDatabase()
    .prepare(
      `SELECT DISTINCT json_extract(t.data,'$.worktree.id') id, t.chat, c.title
       FROM turns t LEFT JOIN chat_index c ON c.chat=t.chat
       WHERE (c.scope=? OR c.scope IS NULL) AND t.data LIKE '%"worktree"%'
         AND json_valid(t.data) AND json_extract(t.data,'$.worktree.id') IS NOT NULL`,
    )
    .all(project);
  for (const row of chats)
    add(String(row.id), {
      kind: "chat",
      id: String(row.chat),
      title: String(row.title || row.chat),
    });
  const chatIds = new Set(owners.keys());
  for (const id of await jobIds()) {
    const job = live.get(id)?.job ?? (await loadJob(id));
    if (job?.projectId !== project || !job.worktree || job.worktreeCleared) continue;
    add(job.worktree.id, { kind: "job", id: job.id, title: job.task.slice(0, 100) });
    if (!isFinished(job.status)) active.add(job.worktree.id);
  }
  for (const run of await listLiveRuns()) {
    if (run.projectId !== project) continue;
    const cwd = (await readRun(run.id))?.cwd;
    if (!cwd) continue;
    const { root, prefix } = projectWorktreeScope(project);
    const start = join(root, prefix);
    if (cwd.startsWith(start)) active.add(cwd.slice(start.length, start.length + 8));
  }
  return { owners, active, chatIds };
}

export async function assertCopyAvailable(project: string, id: string, source: "job" | "chat") {
  const { owners, active, chatIds } = await ownership(project);
  const links = owners.get(id)?.length ?? 0;
  if (active.has(id) || (source === "job" ? chatIds.has(id) : links > Number(chatIds.has(id))))
    throw new Error("Копию используют другие чаты или задания");
}

export async function inventory(project: string, path: string) {
  const { root } = await layout(path);
  const scope = projectWorktreeScope(project);
  const entries: string[] = await readdir(scope.root).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return [];
    throw e;
  });
  const records = copyRecords(project);
  const refs = new Map(
    (
      await git(root, [
        "for-each-ref",
        "--format=%(refname:short) %(objectname)",
        "refs/heads/projector/",
      ])
    )
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [name, sha] = line.split(" ");
        return [name!, sha!] as const;
      }),
  );
  const trees = (await rawGit(root, ["worktree", "list", "--porcelain", "-z"]))
    .split("\0\0")
    .filter(Boolean)
    .map((block) => {
      const fields = block.split("\0");
      return {
        path: fields[0]!.slice(9),
        branch: fields.find((f) => f.startsWith("branch refs/heads/"))?.slice(18) ?? "",
        locked: fields.some((f) => f.startsWith("locked")),
        prunable: fields.some((f) => f.startsWith("prunable")),
      };
    });

  const ids = new Set(
    [
      ...records.map((r) => r.id),
      ...entries.filter((f) => f.startsWith(scope.prefix)).map((f) => f.slice(scope.prefix.length)),
      ...Array.from(refs.keys(), (b) => b.slice(10)),
      ...trees
        .filter((t) => t.path.startsWith(join(scope.root, scope.prefix)))
        .map((t) => t.path.slice(join(scope.root, scope.prefix).length)),
    ].filter((id) => /^[a-f0-9]{8}$/.test(id)),
  );
  const { owners, active } = ids.size
    ? await ownership(project)
    : { owners: new Map<string, Owner[]>(), active: new Set<string>() };
  const current = await git(root, ["branch", "--show-current"]);
  const rows = [];
  for (const id of ids) {
    const record = records.find((r) => r.id === id);
    const folder = folderOf(project, id);
    const tree = trees.find((t) => resolve(t.path) === resolve(folder));
    const branch = branchOf(id);
    const head = refs.get(branch);
    const exists = entries.includes(scope.prefix + id);
    if (!head && !tree && !exists) continue;
    const linked = owners.get(id) ?? [];
    const target = record?.target || "";
    let ahead: number | null = null;
    let dirty = false;
    let ignored = false;
    let issue = "";
    let adoptTarget = "";
    if (
      !head ||
      !!tree !== exists ||
      (tree && tree.branch !== branch) ||
      trees.some((t) => t !== tree && t.branch === branch)
    )
      issue = "Проверьте связь ветки и папки";
    else if (tree?.locked) issue = "Дерево заблокировано";
    else
      try {
        if (tree) {
          if (!record && current && current !== branch) {
            const base = await git(folder, ["rev-parse", "--verify", BASE_REF + "^{commit}"]).catch(
              () => "",
            );
            if (
              base &&
              (await git(root, ["merge-base", "--is-ancestor", base, "HEAD"]).then(
                () => true,
                () => false,
              ))
            )
              adoptTarget = current;
          }
          const status = await rawGit(folder, [
            "status",
            "--porcelain",
            "--ignored",
            "-unormal",
            "-z",
            "--ignore-submodules=none",
          ]);
          dirty = !!status;
          ignored = status.split("\0").some((entry) => entry.startsWith("!! "));
        }
        if (target)
          ahead = Number(
            await git(root, ["rev-list", "--count", "refs/heads/" + target + ".." + head]),
          );
      } catch {
        issue = "Не удалось проверить состояние";
      }
    const pinned = !!record?.pinned;
    const busy = active.has(id);
    const free = !!record && !issue && !busy && !linked.length && !dirty && !pinned;
    rows.push({
      id,
      branch,
      path: tree?.path ?? (exists ? folder : ""),
      head,
      target,
      linked,
      ahead,
      dirty,
      ignored,
      pinned,
      busy,
      issue,
      managed: !!record,
      adoptTarget: !issue && !busy ? adoptTarget : "",
      restore: !!record && !issue && !tree && !busy && !!head,
      attach: !!record && !issue && !!tree && !busy && !linked.length,
      clean: free && ahead === 0,
      remove: !!record && !issue && !busy && !linked.length && !pinned && !!tree,
      release: free && !!tree,
    });
  }
  for (const tree of trees) {
    if (rows.some((r) => r.path === tree.path)) continue;
    rows.push({
      id: "",
      branch: tree.branch || "detached HEAD",
      path: tree.path,
      external: resolve(tree.path) === resolve(root) ? "Папка проекта" : "Внешнее дерево",
      prunable: tree.prunable,
      remove: resolve(tree.path) !== resolve(root) && !tree.locked,
    });
  }
  return rows;
}

export async function manageCopy(
  project: string,
  path: string,
  id: string,
  action: string,
  expected: string,
  target = "",
  treePath = "",
) {
  if (!id && action === "remove") {
    const row = (await inventory(project, path)).find((item) => !item.id && item.path === treePath);
    if (!row?.remove || row.external !== "Внешнее дерево")
      throw new Error("Обновите список рабочих деревьев");
    if (row.prunable) await git(path, ["worktree", "prune"]);
    else await git(path, ["worktree", "remove", "--force", row.path]);
    return;
  }
  const row = (await inventory(project, path)).find((r) => r.id === id);
  if (!row || !id || !row.head || row.head !== expected)
    throw new Error("Обновите список рабочих деревьев");
  if (action === "adopt" && target && row.adoptTarget === target) {
    await worktreeCwd(project, id, path);
    registerCopy(project, id, target);
    pinCopy(project, id, true);
    return;
  }
  if (!row.managed) throw new Error("Принадлежность копии не подтверждена");
  if (action === "restore" && row.restore) {
    const folder = folderOf(project, id);
    await mkdir(projectWorktreeScope(project).root, { recursive: true, mode: 0o700 });
    const original = copyRecords(project).find((record) => record.id === id)?.base;
    const base = original
      ? await git(path, ["rev-parse", "--verify", original + "^{commit}"])
      : row.target
        ? await git(path, ["merge-base", expected, "refs/heads/" + row.target])
        : expected;
    await git(path, ["worktree", "add", "--", folder, row.branch]);
    await git(folder, ["update-ref", BASE_REF, base]);
    return;
  }
  if (action === "pin" || action === "unpin") return pinCopy(project, id, action === "pin");
  if (action === "release" && row.release) {
    rememberBase(
      project,
      id,
      await git(row.path, ["rev-parse", "--verify", BASE_REF + "^{commit}"]),
    );
    await git(path, ["worktree", "remove", row.path]);
    pinCopy(project, id, true);
    return;
  }
  if (action === "remove") {
    if (!row.remove) throw new Error("Удаление недоступно. Обновите список");
    await removeWorktree(project, id, path);
    return;
  }
  if (action !== "clean" || !row.clean) throw new Error("Очистка недоступна. Обновите список");
  if (row.path) await git(path, ["worktree", "remove", row.path]);
  await git(path, ["merge-base", "--is-ancestor", expected, "refs/heads/" + row.target]);
  await git(path, ["update-ref", "--no-deref", "-d", "refs/heads/" + row.branch, expected]);
  forgetCopy(project, id);
}
