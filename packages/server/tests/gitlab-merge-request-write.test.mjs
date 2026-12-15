import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

process.env.PROJECTOR_SECRET_STORE = "file";

const repository = "gitlab.com/group/project";
const id = encodeURIComponent("group/project");

async function setup(token = "glpat-write-token", login = "alice") {
  const root = await mkdtemp(join(tmpdir(), "projector-gitlab-mr-write-"));
  process.env.XDG_DATA_HOME = join(root, "data");
  const { updateIntegration } = await import("../modules/integration-store/index.ts");
  await updateIntegration("gitlab", () => ({
    enabled: true,
    settings: { url: "https://gitlab.com", directory: join(root, "projects") },
    credentials: token ? { token, login } : {},
  }));
  onTestFinished(async () => {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });
}

function mockFetch(handler) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    expect(init.redirect, "GitLab redirects are forbidden").toBe("error");
    return handler(url instanceof URL ? url.href : typeof url === "string" ? url : url.url, init);
  });
}

test("GitLab merge request detail loads threaded discussions, diff positions and approval flags", async () => {
  await setup("glpat-read-write", "alice");
  mockFetch((address) => {
    const path = new URL(address).pathname;
    if (path === `/api/v4/projects/${id}/merge_requests/15`)
      return Response.json({
        iid: 15,
        title: "Refactor auth",
        state: "opened",
        author: { username: "bob", avatar_url: "" },
        source_branch: "feat/auth",
        target_branch: "main",
        changes_count: "0",
        commits_count: 1,
      });
    if (path === `/api/v4/projects/${id}/merge_requests/15/award_emoji`) return Response.json([]);
    if (path === `/api/v4/projects/${id}/merge_requests/15/approvals`)
      return Response.json({
        approved_by: [{ user: { id: 1, username: "alice", avatar_url: "" } }],
        approvals_required: 2,
        approvals_left: 1,
        user_has_approved: true,
        user_can_approve: false,
      });
    if (path === `/api/v4/projects/${id}/merge_requests/15/discussions`)
      return Response.json([
        {
          id: "sys-only",
          individual_note: true,
          notes: [
            { id: 10, system: true, body: "assigned to @alice", author: { username: "bob" } },
          ],
        },
        {
          id: "disc-1",
          individual_note: false,
          notes: [
            {
              id: 20,
              system: false,
              body: "Please handle null",
              author: { username: "bob", avatar_url: "" },
              created_at: "2025-01-01T10:00:00Z",
              resolvable: true,
              resolved: false,
              position: {
                new_path: "src/auth.ts",
                old_path: "src/auth.ts",
                new_line: 42,
              },
            },
            {
              id: 21,
              system: false,
              body: "Fixed!",
              author: { username: "alice", avatar_url: "" },
              created_at: "2025-01-01T11:00:00Z",
              resolvable: true,
              resolved: false,
            },
          ],
        },
        {
          id: "disc-2",
          individual_note: false,
          notes: [
            {
              id: 30,
              system: false,
              body: "Typo",
              author: { username: "bob", avatar_url: "" },
              created_at: "2025-01-01T09:00:00Z",
              resolvable: true,
              resolved: true,
              resolved_by: { username: "alice", avatar_url: "" },
              resolved_at: "2025-01-01T09:30:00Z",
            },
          ],
        },
      ]);
    if (path === `/api/v4/projects/${id}/merge_requests/15/diffs`) return Response.json([]);
    return Response.json({}, { status: 404 });
  });

  const { browseGitlabMergeRequest } = await import("../modules/gitlab/index.ts");
  const detail = await browseGitlabMergeRequest(repository, 15);
  expect(detail.canWrite).toBe(true);
  expect(detail.approvals).toStrictEqual({
    approvedBy: [{ login: "alice", avatarUrl: "" }],
    required: 2,
    left: 1,
    userHasApproved: true,
    userCanApprove: false,
  });
  expect(detail.discussions).toHaveLength(2);
  expect(detail.discussions[0]).toMatchObject({
    id: "disc-1",
    individualNote: false,
    resolvable: true,
    resolved: false,
  });
  expect(detail.discussions[0].notes[0].position).toStrictEqual({
    path: "src/auth.ts",
    line: 42,
  });
  expect(detail.discussions[0].notes).toHaveLength(2);
  expect(detail.discussions[1]).toMatchObject({
    id: "disc-2",
    resolvable: true,
    resolved: true,
    resolvedBy: { login: "alice", avatarUrl: "" },
  });
  expect(detail.comments).toHaveLength(3);
});

test("GitLab merge request write actions create comments, reply, resolve and approve/unapprove", async () => {
  await setup("glpat-write", "alice");
  const requests = [];
  mockFetch((address, init) => {
    const path = new URL(address).pathname;
    const method = init.method ?? "GET";
    const parsed = init.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ method, path, body: parsed });

    if (method === "POST" && path === `/api/v4/projects/${id}/merge_requests/7/notes`)
      return Response.json({
        id: 101,
        body: parsed.body,
        author: { username: "alice", avatar_url: "" },
        created_at: "2025-01-02T00:00:00Z",
        resolvable: false,
        resolved: false,
      });
    if (method === "POST" && path === `/api/v4/projects/${id}/merge_requests/7/discussions`)
      return Response.json({
        id: "thread-abc",
        individual_note: false,
        notes: [
          {
            id: 102,
            body: parsed.body,
            author: { username: "alice", avatar_url: "" },
            created_at: "2025-01-02T00:01:00Z",
            resolvable: true,
            resolved: false,
          },
        ],
      });
    if (
      method === "POST" &&
      path === `/api/v4/projects/${id}/merge_requests/7/discussions/thread-abc/notes`
    )
      return Response.json({
        id: 103,
        body: parsed.body,
        author: { username: "alice", avatar_url: "" },
        created_at: "2025-01-02T00:02:00Z",
        resolvable: true,
        resolved: false,
      });
    if (
      method === "PUT" &&
      path === `/api/v4/projects/${id}/merge_requests/7/discussions/thread-abc`
    )
      return Response.json({
        id: "thread-abc",
        individual_note: false,
        notes: [
          {
            id: 102,
            body: "Needs test",
            author: { username: "bob", avatar_url: "" },
            created_at: "2025-01-02T00:01:00Z",
            resolvable: true,
            resolved: parsed.resolved,
            resolved_by: parsed.resolved ? { username: "alice", avatar_url: "" } : null,
          },
        ],
      });
    if (method === "POST" && path === `/api/v4/projects/${id}/merge_requests/7/approve`)
      return Response.json({
        approved_by: [{ user: { id: 1, username: "alice", avatar_url: "" } }],
        approvals_required: 1,
        approvals_left: 0,
        user_has_approved: true,
        user_can_approve: false,
      });
    if (method === "POST" && path === `/api/v4/projects/${id}/merge_requests/7/unapprove`)
      return new Response(null, { status: 204 });
    if (method === "GET" && path === `/api/v4/projects/${id}/merge_requests/7/approvals`)
      return Response.json({
        approved_by: [],
        approvals_required: 1,
        approvals_left: 1,
        user_has_approved: false,
        user_can_approve: true,
      });
    return Response.json({}, { status: 404 });
  });

  const {
    createGitlabMergeRequestComment,
    replyGitlabMergeRequestDiscussion,
    resolveGitlabMergeRequestDiscussion,
    approveGitlabMergeRequest,
    unapproveGitlabMergeRequest,
  } = await import("../modules/gitlab/index.ts");

  const note = await createGitlabMergeRequestComment(repository, 7, "LGTM!", false);
  expect(note).toMatchObject({
    id: "101",
    individualNote: true,
    resolvable: false,
    resolved: false,
  });

  const thread = await createGitlabMergeRequestComment(repository, 7, "Needs test", true);
  expect(thread).toMatchObject({
    id: "thread-abc",
    individualNote: false,
    resolvable: true,
    resolved: false,
  });

  const reply = await replyGitlabMergeRequestDiscussion(repository, 7, "thread-abc", "Added");
  expect(reply).toMatchObject({ id: 103, body: "Added" });

  const resolved = await resolveGitlabMergeRequestDiscussion(repository, 7, "thread-abc", true);
  expect(resolved).toMatchObject({
    id: "thread-abc",
    resolved: true,
    resolvedBy: { login: "alice", avatarUrl: "" },
  });

  const reopened = await resolveGitlabMergeRequestDiscussion(repository, 7, "thread-abc", false);
  expect(reopened.resolved).toBe(false);

  const approved = await approveGitlabMergeRequest(repository, 7);
  expect(approved.approvals).toMatchObject({
    required: 1,
    left: 0,
    userHasApproved: true,
    userCanApprove: false,
  });
  expect(approved.reviews).toHaveLength(1);

  const unapproved = await unapproveGitlabMergeRequest(repository, 7);
  expect(unapproved.approvals).toMatchObject({
    approvedBy: [],
    required: 1,
    left: 1,
    userHasApproved: false,
    userCanApprove: true,
  });
  expect(unapproved.reviews).toStrictEqual([]);

  expect(requests.map((r) => `${r.method} ${r.path}`)).toStrictEqual([
    `POST /api/v4/projects/${id}/merge_requests/7/notes`,
    `POST /api/v4/projects/${id}/merge_requests/7/discussions`,
    `POST /api/v4/projects/${id}/merge_requests/7/discussions/thread-abc/notes`,
    `PUT /api/v4/projects/${id}/merge_requests/7/discussions/thread-abc`,
    `PUT /api/v4/projects/${id}/merge_requests/7/discussions/thread-abc`,
    `POST /api/v4/projects/${id}/merge_requests/7/approve`,
    `POST /api/v4/projects/${id}/merge_requests/7/unapprove`,
    `GET /api/v4/projects/${id}/merge_requests/7/approvals`,
  ]);
});

test("GitLab merge request write actions reject anonymous users and invalid inputs", async () => {
  await setup("");
  const {
    createGitlabMergeRequestComment,
    replyGitlabMergeRequestDiscussion,
    resolveGitlabMergeRequestDiscussion,
    approveGitlabMergeRequest,
  } = await import("../modules/gitlab/index.ts");

  await expect(createGitlabMergeRequestComment(repository, 7, "   ")).rejects.toMatchObject({
    status: 400,
  });
  await expect(
    replyGitlabMergeRequestDiscussion(repository, 7, "../evil", "hi"),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    resolveGitlabMergeRequestDiscussion(repository, 7, "disc-1", "yes"),
  ).rejects.toMatchObject({ status: 400 });
  await expect(createGitlabMergeRequestComment(repository, 7, "Hello")).rejects.toMatchObject({
    status: 401,
  });
  await expect(approveGitlabMergeRequest(repository, 7)).rejects.toMatchObject({
    status: 401,
  });
});

test("GitLab merge request unapprove handles 201 empty body and approve maps 409 conflict", async () => {
  await setup("glpat-write", "alice");
  mockFetch((address, init) => {
    const path = new URL(address).pathname;
    const method = init.method ?? "GET";
    if (method === "POST" && path === `/api/v4/projects/${id}/merge_requests/9/unapprove`)
      return new Response("", { status: 201 });
    if (method === "GET" && path === `/api/v4/projects/${id}/merge_requests/9/approvals`)
      return Response.json({
        approved_by: [],
        approvals_required: 1,
        approvals_left: 1,
        user_has_approved: false,
      });
    if (method === "POST" && path === `/api/v4/projects/${id}/merge_requests/9/approve`)
      return Response.json({ message: "SHA does not match" }, { status: 409 });
    return Response.json({}, { status: 404 });
  });

  const { approveGitlabMergeRequest, unapproveGitlabMergeRequest } =
    await import("../modules/gitlab/index.ts");

  const unapproved = await unapproveGitlabMergeRequest(repository, 9);
  expect(unapproved.approvals.userHasApproved).toBe(false);
  expect(unapproved.reviews).toStrictEqual([]);

  await expect(approveGitlabMergeRequest(repository, 9, "stale-sha")).rejects.toMatchObject({
    status: 409,
  });
});
