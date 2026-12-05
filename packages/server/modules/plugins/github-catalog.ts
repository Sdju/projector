import {
  externalThemeId,
  validatePluginManifest,
  validateThemeSettings,
  validateThemeTokens,
  type AvailableTheme,
  type PluginManifest,
} from "@ai-projector/core/modules/plugins/index.ts";
import { parsePluginGitSource, type PluginInstallOrigin } from "./source.ts";
import { installedProjectorVersion } from "./version.ts";
import type { PluginSearchResult } from "./search.ts";

const repository = "Sdju/projector";
const branch = "master";
const directory = "plugins";
const cacheTtlMs = 5 * 60_000;
const maxFileBytes = 1_000_000;

interface CachedCatalog {
  base: string;
  expiresAt: number;
  items: PluginSearchResult[];
  manifests: Map<string, PluginManifest>;
}

let cached: CachedCatalog | undefined;

function apiBase(): string {
  const base = process.env.PROJECTOR_GITHUB_API ?? "https://api.github.com";
  return base.endsWith("/") ? base : `${base}/`;
}

function githubHeaders(): Record<string, string> {
  const token = process.env.GITHUB_TOKEN?.trim();
  return {
    accept: "application/vnd.github+json",
    "user-agent": "projector-plugin-catalog",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}

async function readJson(url: URL): Promise<unknown> {
  const response = await fetch(url, {
    headers: githubHeaders(),
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`GitHub ответил ${response.status}`);
  return response.json();
}

function apiUrl(base: string, path: string): URL {
  return new URL(path.replace(/^\/+/, ""), base);
}

async function readGitHubTextFile(
  base: string,
  ownerRepo: string,
  filePath: string,
  ref?: string,
): Promise<string | null> {
  const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
  const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(apiUrl(base, `repos/${ownerRepo}/contents/${encodedPath}${query}`), {
    headers: githubHeaders(),
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub ответил ${response.status}`);
  const file = (await response.json()) as unknown;
  if (!file || typeof file !== "object" || !("content" in file) || typeof file.content !== "string")
    return null;
  const decoded = Buffer.from(file.content.replace(/\s/g, ""), "base64").toString("utf8");
  if (decoded.length > maxFileBytes) throw new Error("Файл плагина слишком большой");
  return decoded;
}

async function loadGitHubPlugins(base: string): Promise<PluginSearchResult[]> {
  if (cached && cached.base === base && cached.expiresAt > Date.now()) return cached.items;
  const listing = await readJson(
    apiUrl(base, `repos/${repository}/contents/${directory}?ref=${branch}`),
  );
  if (!Array.isArray(listing)) throw new Error("GitHub вернул некорректный каталог плагинов");
  const manifests = new Map<string, PluginManifest>();
  const packages = await Promise.all(
    listing.map(async (entry): Promise<PluginSearchResult | undefined> => {
      if (!entry || typeof entry !== "object") return undefined;
      const item = entry as Record<string, unknown>;
      if (
        item.type !== "dir" ||
        typeof item.name !== "string" ||
        !/^[a-z0-9._-]+$/i.test(item.name)
      )
        return undefined;
      if (typeof item.download_url === "string") return undefined;
      try {
        const text = await readGitHubTextFile(
          base,
          repository,
          `${directory}/${item.name}/package.json`,
          branch,
        );
        if (!text) return undefined;
        const manifest = validatePluginManifest(JSON.parse(text), {
          projectorVersion: installedProjectorVersion(),
        });
        const source = `github:${repository}#${branch}:${directory}/${item.name}`;
        manifests.set(source, manifest);
        return {
          name: manifest.name,
          version: manifest.version,
          description: manifest.description,
          official: true,
          source,
          build: typeof manifest.projector.build === "string",
        };
      } catch {
        return undefined;
      }
    }),
  );
  const items = packages.filter((item) => item !== undefined);
  cached = { base, expiresAt: Date.now() + cacheTtlMs, items, manifests };
  return items;
}

export async function searchGitHubPlugins(query: string): Promise<PluginSearchResult[]> {
  const items = await loadGitHubPlugins(apiBase());
  const filter = query.trim().toLowerCase();
  if (!filter) return items;
  return items.filter((item) =>
    `${item.name} ${item.description ?? ""}`.toLowerCase().includes(filter),
  );
}

/** Fast preview via GitHub Contents API without cloning the full repository. */
export async function previewGitHubPlugin(specifier: string): Promise<
  | {
      manifest: PluginManifest;
      readme: string | null;
      origin: PluginInstallOrigin;
      themes: AvailableTheme[];
    }
  | undefined
> {
  const parsed = parsePluginGitSource(specifier);
  if (!parsed) return undefined;
  const match = /^https:\/\/github\.com\/([a-z0-9_.-]+\/[a-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(
    parsed.url,
  );
  if (!match) return undefined;
  const ownerRepo = match[1];
  const base = apiBase();
  const prefix = parsed.path ? `${parsed.path}/` : "";
  const cachedManifest =
    cached && cached.base === base && cached.expiresAt > Date.now()
      ? cached.manifests.get(specifier.trim())
      : undefined;
  const manifestPromise = cachedManifest
    ? Promise.resolve(cachedManifest)
    : readGitHubTextFile(base, ownerRepo, `${prefix}package.json`, parsed.ref).then((text) => {
        if (!text) throw new Error("package.json не найден в GitHub-репозитории");
        return validatePluginManifest(JSON.parse(text), {
          projectorVersion: installedProjectorVersion(),
        });
      });
  const readmePromise = readGitHubTextFile(base, ownerRepo, `${prefix}README.md`, parsed.ref).then(
    (text) => text ?? readGitHubTextFile(base, ownerRepo, `${prefix}readme.md`, parsed.ref),
  );
  const [manifest, readme] = await Promise.all([manifestPromise, readmePromise]);
  const themes: AvailableTheme[] = [];
  const themeEntries = manifest.projector.contributes.themes ?? [];
  if (themeEntries.length) {
    const loaded = await Promise.all(
      themeEntries.map(async (theme): Promise<AvailableTheme | undefined> => {
        try {
          const text = await readGitHubTextFile(
            base,
            ownerRepo,
            `${prefix}${theme.tokens}`,
            parsed.ref,
          );
          if (!text) return undefined;
          const tokens = validateThemeTokens(JSON.parse(text));
          const settings = validateThemeSettings(theme.settings);
          return {
            id: externalThemeId(manifest.name, theme.id),
            packageName: manifest.name,
            title: theme.title,
            description: theme.description,
            mode: theme.mode,
            tokens,
            ...(settings ? { settings } : {}),
          };
        } catch {
          return undefined;
        }
      }),
    );
    for (const theme of loaded) if (theme) themes.push(theme);
  }
  return {
    manifest,
    readme,
    origin: {
      kind: "git",
      url: parsed.url,
      ref: parsed.ref,
      path: parsed.path,
      commit: parsed.ref ?? "HEAD",
    },
    themes,
  };
}
