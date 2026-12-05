const csp = [
  "default-src 'none'", "script-src 'self'", "base-uri 'none'", "frame-ancestors 'none'",
  "form-action 'none'", "media-src 'self' blob:",
  "connect-src 'self' https://api.liveavatar.com wss://*.liveavatar.com https://*.livekit.cloud wss://*.livekit.cloud",
].join("; ");

export function renderNalediStagingPage(csrfToken) {
  if (typeof csrfToken !== "string" || csrfToken.length < 16 || csrfToken.length > 256) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const escaped = csrfToken.replace(/[^a-zA-Z0-9_-]/g, c => "&#" + c.charCodeAt(0) + ";");
  return new Response(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="naledi-csrf" content="${escaped}">
<title>Naledi sandbox · Thebe Live</title>
<main>
  <h1>Naledi AI</h1>
  <p>Private sandbox for synthetic test sessions.</p>
  <video id="naledi-video" autoplay playsinline width="360" aria-label="Naledi avatar"></video>
  <p role="status" id="naledi-status">Loading sandbox controls…</p>
  <label><input type="checkbox" id="naledi-consent"> I consent to microphone use for this sandbox session</label>
  <button id="naledi-start" type="button" disabled>Start session</button>
  <button id="naledi-stop" type="button" disabled>End session</button>
</main>
<script type="module" src="/naledi/assets/naledi-client.js"></script>
</html>`, {
    headers: {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store",
      "Content-Security-Policy": csp, "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff", "Permissions-Policy": "camera=(), microphone=(self)",
    },
  });
}
