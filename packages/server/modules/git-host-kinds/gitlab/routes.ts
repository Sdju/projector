import {
  browseGitlabAsset,
  browseGitlabCommit,
  browseGitlabCompareChanges,
  browseGitlabCompareFile,
  browseGitlabComparison,
  browseGitlabDirectories,
  browseGitlabFile,
  browseGitlabIcon,
  browseGitlabIssue,
  browseGitlabIssues,
  browseGitlabJob,
  browseGitlabLog,
  browseGitlabMergeRequest,
  browseGitlabMergeRequestDiff,
  browseGitlabMergeRequestFiles,
  browseGitlabMergeRequests,
  browseGitlabPipelines,
  browseGitlabPipeline,
  browseGitlabRelease,
  browseGitlabReleases,
  browseGitlabRepository,
  browseGitlabTree,
  downloadGitlabReleaseSource,
  searchGitlabBlobs,
} from "../../gitlab/index.ts";
import { sendDownload } from "../../http/index.ts";
import { json, type RouteDefinition, type RouteHandler } from "../../transport/index.ts";
import { letterIconSvg } from "../../projects/index.ts";
import { sendIconBytes } from "../../project-presentation/index.ts";
import { gitlabMergeRequestRoutes } from "./merge-requests.ts";

const text = (url: URL, key: string) => url.searchParams.get(key) || "";

function endpoint(
  method: string | readonly string[],
  path: string,
  handler: RouteHandler,
): RouteDefinition {
  return {
    method,
    path,
    handler: (context) => {
      context.res.setHeader("Cache-Control", "no-store");
      return handler(context);
    },
  };
}

/** GitLab readonly browsing and merge request write routes, mounted under `/api/integrations/gitlab`. */
export function gitlabRoutes(): RouteDefinition[] {
  return [
    endpoint("GET", "/api/integrations/gitlab/browse/directories", async ({ res, url }) => {
      json(
        res,
        200,
        await browseGitlabDirectories(
          text(url, "path"),
          url.searchParams.get("complete") === "true",
        ),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/icon", async ({ res, url }) => {
      const repository = text(url, "repository");
      const icon = await browseGitlabIcon(repository, text(url, "ref") || text(url, "sha")).catch(
        () => null,
      );
      sendIconBytes(
        res,
        icon?.mime ?? "image/svg+xml",
        icon?.bytes ??
          Buffer.from(letterIconSvg(repository.split("/").filter(Boolean).at(-1) || "GitLab")),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/asset", async ({ res, url }) => {
      const asset = await browseGitlabAsset(
        text(url, "repository"),
        text(url, "sha"),
        text(url, "path"),
      );
      res.setHeader("Content-Type", asset.mime);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
      res.end(asset.bytes);
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/repository", async ({ res, url }) => {
      json(res, 200, await browseGitlabRepository(text(url, "repository"), text(url, "ref")));
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/tree", async ({ res, url }) => {
      json(
        res,
        200,
        await browseGitlabTree(
          text(url, "repository"),
          text(url, "sha"),
          text(url, "path"),
          text(url, "recursive") === "true",
        ),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/file", async ({ res, url }) => {
      json(
        res,
        200,
        await browseGitlabFile(text(url, "repository"), text(url, "sha"), text(url, "path")),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/log", async ({ res, url }) => {
      json(
        res,
        200,
        await browseGitlabLog(text(url, "repository"), Object.fromEntries(url.searchParams)),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/commit", async ({ res, url }) => {
      json(res, 200, await browseGitlabCommit(text(url, "repository"), text(url, "hash")));
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/commit-diff", async ({ res, url }) => {
      json(
        res,
        200,
        await browseGitlabComparison(text(url, "repository"), text(url, "hash"), text(url, "path")),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/issues", async ({ res, url }) => {
      json(
        res,
        200,
        await browseGitlabIssues(text(url, "repository"), Object.fromEntries(url.searchParams)),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/issue", async ({ res, url }) => {
      json(
        res,
        200,
        await browseGitlabIssue(text(url, "repository"), Number(url.searchParams.get("number"))),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/merge-requests", async ({ res, url }) => {
      json(
        res,
        200,
        await browseGitlabMergeRequests(
          text(url, "repository"),
          Object.fromEntries(url.searchParams),
        ),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/merge-request", async ({ res, url }) => {
      json(
        res,
        200,
        await browseGitlabMergeRequest(
          text(url, "repository"),
          Number(url.searchParams.get("number")),
        ),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/merge-request-files", async ({ res, url }) => {
      json(
        res,
        200,
        await browseGitlabMergeRequestFiles(
          text(url, "repository"),
          Number(url.searchParams.get("number")),
        ),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/compare-changes", async ({ res, url }) => {
      json(
        res,
        200,
        await browseGitlabCompareChanges(
          text(url, "repository"),
          text(url, "from"),
          text(url, "to"),
        ),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/compare-file", async ({ res, url }) => {
      json(
        res,
        200,
        await browseGitlabCompareFile(
          text(url, "repository"),
          text(url, "from"),
          text(url, "to"),
          text(url, "path"),
          url.searchParams.get("originalPath") || undefined,
        ),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/search", async ({ res, url }) => {
      json(
        res,
        200,
        await searchGitlabBlobs(text(url, "repository"), Object.fromEntries(url.searchParams)),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/merge-request-diff", async ({ res, url }) => {
      json(
        res,
        200,
        await browseGitlabMergeRequestDiff(
          text(url, "repository"),
          Number(url.searchParams.get("number")),
          text(url, "path"),
          text(url, "head"),
          text(url, "base"),
        ),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/pipelines", async ({ res, url }) => {
      json(
        res,
        200,
        await browseGitlabPipelines(text(url, "repository"), Object.fromEntries(url.searchParams)),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/pipeline", async ({ res, url }) => {
      json(res, 200, await browseGitlabPipeline(text(url, "repository"), text(url, "id")));
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/job", async ({ res, url }) => {
      json(res, 200, await browseGitlabJob(text(url, "repository"), text(url, "id")));
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/releases", async ({ res, url }) => {
      json(
        res,
        200,
        await browseGitlabReleases(text(url, "repository"), Object.fromEntries(url.searchParams)),
      );
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/release", async ({ res, url }) => {
      json(res, 200, await browseGitlabRelease(text(url, "repository"), text(url, "tag")));
    }),
    endpoint("GET", "/api/integrations/gitlab/browse/release-source", async ({ res, url }) => {
      const download = await downloadGitlabReleaseSource(
        text(url, "repository"),
        text(url, "tag"),
        text(url, "format"),
      );
      sendDownload(res, download.response, download.name, download.contentType);
    }),
    ...gitlabMergeRequestRoutes(),
  ];
}
