/**
 * Security response headers (Tier 2 zero-break set).
 *
 * Enforced: nosniff, Referrer-Policy, Permissions-Policy (microphone
 * stays available to self for voice interviews), COOP
 * same-origin-allow-popups (OAuth popups keep working), and HSTS on
 * https requests only.
 *
 * Content-Security-Policy ships REPORT-ONLY: the policy below is the
 * intended end state, but enforcing it before observing real reports
 * risks breaking Google Fonts, Supabase, ElevenLabs WebRTC, the PWA
 * worker, or Lovable's preview. Collect violations first (see
 * docs/tier2-setup.md), then promote to enforcing.
 *
 * X-Frame-Options is deliberately NOT set: Lovable embeds the app
 * preview in an iframe, and SAMEORIGIN/DENY would blank the editor
 * preview. Framing is instead covered by `frame-ancestors` inside the
 * report-only CSP (self + Lovable domains), to be enforced with the
 * rest of the policy once reports are clean.
 */

export const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: data:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.elevenlabs.io wss://api.elevenlabs.io",
  "worker-src 'self' blob:",
  "frame-src 'self'",
  "frame-ancestors 'self' https://lovable.dev https://*.lovable.dev https://*.lovableproject.com",
  "base-uri 'self'",
  "form-action 'self' https://checkout.stripe.com",
  "object-src 'none'",
].join("; ");

export function securityHeaders(requestUrl: string): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), geolocation=(), microphone=(self), payment=(self)",
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "Content-Security-Policy-Report-Only": CSP_REPORT_ONLY,
  };
  try {
    if (new URL(requestUrl).protocol === "https:") {
      headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
    }
  } catch {
    // Unparseable request URL: skip HSTS rather than guessing.
  }
  return headers;
}

/** Return a copy of `response` with any missing security headers added. */
export function withSecurityHeaders(response: Response, requestUrl: string): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(securityHeaders(requestUrl))) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
