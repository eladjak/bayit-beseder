import webpush from "web-push";
import { isAllowedPushEndpoint } from "@/lib/push-endpoint";

// ============================================
// Web Push notification sender (server-side)
// ============================================

function getVapidConfig() {
  return {
    publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "",
    privateKey: process.env.VAPID_PRIVATE_KEY ?? "",
    subject: process.env.VAPID_SUBJECT ?? "mailto:bayit-beseder@example.com",
  };
}

/**
 * Configure web-push with VAPID credentials.
 * Call this before sending any push notification.
 */
function ensureVapidConfigured(): boolean {
  const { publicKey, privateKey, subject } = getVapidConfig();
  if (!publicKey || !privateKey) {
    console.warn("[push] VAPID keys not configured");
    return false;
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);
  return true;
}

/**
 * A push subscription as stored in the database.
 */
export interface PushSubscriptionData {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

/**
 * Payload for a push notification.
 */
export interface PushPayload {
  title: string;
  body: string;
  icon?: string;
  badge?: string;
  tag?: string;
  url?: string;
}

/**
 * Send a push notification to a single subscription.
 * Returns true on success, false on failure (including expired subscriptions).
 *
 * Security invariants:
 * - Re-validates the endpoint against the HTTPS push-service allowlist before
 *   sending (defense in depth against pre-existing DB rows).
 * - web-push uses Node's `https.request`, which never follows HTTP redirects;
 *   any 3xx status is explicitly rejected without following `Location`.
 */
export async function sendPushNotification(
  subscription: PushSubscriptionData,
  payload: PushPayload
): Promise<{ success: boolean; expired?: boolean }> {
  if (!isAllowedPushEndpoint(subscription?.endpoint)) {
    console.warn("[push] Refused send to disallowed push endpoint");
    return { success: false };
  }

  if (!ensureVapidConfigured()) {
    return { success: false };
  }

  const pushPayload = JSON.stringify({
    title: payload.title,
    body: payload.body,
    icon: payload.icon ?? "/icons/icon-192.png",
    badge: payload.badge ?? "/icons/icon-192.png",
    tag: payload.tag ?? "bayit-beseder",
    data: { url: payload.url ?? "/dashboard" },
  });

  try {
    await webpush.sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: subscription.keys,
      },
      pushPayload,
      { TTL: 60 * 60, timeout: 10_000 } // 1 hour TTL, 10s socket timeout; https.request never follows redirects
    );
    return { success: true };
  } catch (error: unknown) {
    const statusCode = (error as { statusCode?: number }).statusCode;
    // 410 Gone or 404 = subscription expired/invalid
    if (statusCode === 410 || statusCode === 404) {
      return { success: false, expired: true };
    }
    if (typeof statusCode === "number" && statusCode >= 300 && statusCode < 400) {
      console.warn(`[push] Refused redirect status ${statusCode} from push service`);
      return { success: false };
    }
    console.error("[push] Failed to send:", error);
    return { success: false };
  }
}

/**
 * Send push notification to multiple subscriptions.
 * Returns summary of results and list of expired subscription endpoints.
 */
export async function sendPushToAll(
  subscriptions: PushSubscriptionData[],
  payload: PushPayload
): Promise<{
  sent: number;
  failed: number;
  expired: string[];
}> {
  if (subscriptions.length === 0) {
    return { sent: 0, failed: 0, expired: [] };
  }

  const results = await Promise.allSettled(
    subscriptions.map((sub) => sendPushNotification(sub, payload))
  );

  let sent = 0;
  let failed = 0;
  const expired: string[] = [];

  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    if (result.status === "fulfilled" && result.value.success) {
      sent++;
    } else {
      failed++;
      if (
        result.status === "fulfilled" &&
        result.value.expired
      ) {
        expired.push(subscriptions[i].endpoint);
      }
    }
  }

  return { sent, failed, expired };
}

/**
 * Get the public VAPID key for client-side subscription.
 */
export function getVapidPublicKey(): string {
  return getVapidConfig().publicKey;
}
