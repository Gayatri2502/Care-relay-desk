// Small helpers that the server's files share.
export const plain = (text, status) => new Response(text, {
  status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
});

/** Only this site's own pages may call an address that spends money or opens a record. */
export function fromThisSite(request) {
  try {
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    return new URL(request.headers.get("origin")).host === host;
  } catch {
    return false;
  }
}
