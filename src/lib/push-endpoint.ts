export const MAX_PUSH_BODY_BYTES = 4_096;
export const MAX_PUSH_ENDPOINT_CHARS = 2_048;
export const MAX_PUSH_KEY_CHARS = 256;

const EXACT_ALLOWED_PUSH_HOSTS = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
]);

const WNS_SUBDOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.notify\.windows\.com$/;

export interface SanitizedPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  expirationTime?: number | null;
}

/**
 * Returns true only for HTTPS endpoints hosted on known Web Push services
 * (FCM, Mozilla autopush, Apple Web Push, Windows WNS) with no credentials
 * and no non-standard port.
 */
export function isAllowedPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length === 0 || endpoint.length > MAX_PUSH_ENDPOINT_CHARS) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") return false;
  if (parsed.username !== "" || parsed.password !== "") return false;
  if (parsed.port !== "" && parsed.port !== "443") return false;

  const host = parsed.hostname.toLowerCase();
  if (EXACT_ALLOWED_PUSH_HOSTS.has(host)) return true;
  if (WNS_SUBDOMAIN_RE.test(host)) return true;

  return false;
}

export function validateAndSanitizePushSubscription(
  raw: unknown
): { ok: true; subscription: SanitizedPushSubscription } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Invalid subscription format" };
  }

  const sub = raw as Record<string, unknown>;
  if (!isAllowedPushEndpoint(sub.endpoint)) {
    return { ok: false, error: "Unsupported push endpoint" };
  }

  const keys = sub.keys as Record<string, unknown> | undefined;
  if (
    !keys ||
    typeof keys !== "object" ||
    typeof keys.p256dh !== "string" ||
    typeof keys.auth !== "string" ||
    keys.p256dh.length === 0 ||
    keys.auth.length === 0 ||
    keys.p256dh.length > MAX_PUSH_KEY_CHARS ||
    keys.auth.length > MAX_PUSH_KEY_CHARS
  ) {
    return { ok: false, error: "Invalid subscription keys" };
  }

  const sanitized: SanitizedPushSubscription = {
    endpoint: sub.endpoint,
    keys: {
      p256dh: keys.p256dh,
      auth: keys.auth,
    },
  };

  if (sub.expirationTime === null || (typeof sub.expirationTime === "number" && Number.isFinite(sub.expirationTime))) {
    sanitized.expirationTime = sub.expirationTime;
  }

  return { ok: true, subscription: sanitized };
}
