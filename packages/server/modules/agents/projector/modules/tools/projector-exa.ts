import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

const endpoint = "https://mcp.exa.ai/mcp?tools=web_search_exa";
const limitError =
  "Исчерпан бесплатный лимит Exa. Повторите поиск позже или выберите другой сервис в настройках веб-поиска.";

/** Exa combines several pages in one MCP text block. Only keep public web link formats. */
function parseResults(text: string, count: number): SearchResult[] {
  const results: SearchResult[] = [];
  for (const page of text
    .replaceAll("\r\n", "\n")
    .split(/^Title: (?=[^\n]*\nURL: )/m)
    .slice(1)) {
    const [title, address, ...lines] = page.split("\n");
    const url = address?.slice(5).trim();
    if (!url || !/^https?:\/\//i.test(url) || !URL.canParse(url)) continue;
    const body = lines
      .join("\n")
      .replace(/^(?:(?:Published|Author):[^\n]*\n)*(?:Highlights:|Text:)?/, "");
    results.push({
      title: title?.trim().slice(0, 300) || url,
      url,
      snippet: body.trim().slice(0, 1200),
    });
    if (results.length >= count) break;
  }
  return results;
}

export async function searchExa(
  query: string,
  count: number,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const deadline = AbortSignal.timeout(20_000);
  const abort = signal ? AbortSignal.any([signal, deadline]) : deadline;
  abort.throwIfAborted();
  const client = new Client({ name: "projector", version: "1" });
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    fetch: (url, init) =>
      fetch(url, {
        ...init,
        redirect: "error",
        signal: init?.signal ? AbortSignal.any([init.signal, abort]) : abort,
      }),
  });
  try {
    await client.connect(transport, { signal: abort });
    const reply = await client.callTool(
      {
        name: "web_search_exa",
        arguments: {
          query,
          numResults: count,
          objective: "Find relevant primary sources and passages answering the search query.",
        },
      },
      undefined,
      { signal: abort },
    );
    const text = (Array.isArray(reply.content) ? reply.content : [])
      .flatMap((item) => (item.type === "text" ? [item.text] : []))
      .join("\n");
    if (!reply.isError) {
      const results = parseResults(text, count);
      if (results.length || /^No (?:search )?results/i.test(text)) return results;
    }
    if (/rate.limit|too many requests|quota|\b429\b/i.test(text)) throw new Error(limitError);
    throw new Error("Exa не вернул результаты в ожидаемом формате.");
  } catch (error) {
    signal?.throwIfAborted();
    if (deadline.aborted) throw new Error("Exa не ответил за 20 секунд.");
    if (error instanceof Error && /\b429\b|rate.limit|too many requests/i.test(error.message))
      throw new Error(limitError);
    throw error;
  } finally {
    await client.close();
  }
}
