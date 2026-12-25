import { defineWidget } from "../../widget-catalog/index.ts";

export const gitInfoWidget = defineWidget({
  name: "GitInfo",
  group: "data",
  summary: "git status, diff stats, and commits when answering about a repository",
  props: {
    branch: { type: "string", description: "current branch" },
    upstream: { type: "string", description: "upstream branch, e.g. origin/main" },
    ahead: { type: "number", description: "commits ahead of upstream" },
    behind: { type: "number", description: "commits behind upstream" },
    clean: { type: "boolean", description: "working tree is clean" },
    staged: { type: "number", description: "staged file count" },
    unstaged: { type: "number", description: "unstaged file count" },
    untracked: { type: "number", description: "untracked file count" },
    conflicted: { type: "number", description: "conflicted file count" },
    additions: { type: "number", description: "diff added lines" },
    deletions: { type: "number", description: "diff deleted lines" },
    commits: {
      type: "[{hash, subject, author?, when?}]",
      description: "recent commits",
    },
    files: {
      type: "[{path, status?, additions?, deletions?}]",
      description: "changed files (status: M, A, D, R, etc.)",
    },
  },
  special: true,
  example:
    '<GitInfo branch="main" upstream="origin/main" :ahead="2" :staged="3" :unstaged="1" :untracked="2" :additions="48" :deletions="12" :commits="[{hash:\'a1b2c3d\',subject:\'Add GitInfo\',author:\'Ada\',when:\'2h ago\'}]" :files="[{path:\'core/modules/agent-widgets/git-info/index.ts\',status:\'A\',additions:48,deletions:0}]" />',
});
