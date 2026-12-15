/**
 * Releases the HTTP/1.1 connection slot of a `fetch` response whose body is not read.
 * Without cancelling or draining the stream, Chromium keeps the ResponseBodyLoader and socket
 * slot alive when the response exceeds the pipe buffer, causing cross-tab HOL blocking on HTTP/1.1.
 */
export async function discardResponseBody(
  response: Pick<Response, "body"> | null | undefined,
): Promise<void> {
  try {
    await response?.body?.cancel();
  } catch {
    // The stream may already be consumed, locked, or closed.
  }
}
