import { supabase } from "./supabase";

/**
 * pushService.ts
 * Client-side Web Push utility for Loop.
 * Handles Service Worker registration, permission prompts, and push subscriptions.
 */

const SW_PATH = "/sw.js";

/** Guard: returns true only in environments that support Web Push */
export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/** Returns the current notification permission state */
export function getNotificationPermission(): NotificationPermission | "unsupported" {
  if (!isPushSupported()) return "unsupported";
  return Notification.permission;
}

/**
 * Register the Loop service worker (/sw.js).
 * Safe to call multiple times — returns the existing registration if already registered.
 */
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!isPushSupported()) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration(SW_PATH);
    if (existing) return existing;
    const reg = await navigator.serviceWorker.register(SW_PATH, { scope: "/" });
    console.log("[Loop SW] Registered:", reg.scope);
    return reg;
  } catch (err) {
    console.warn("[Loop SW] Registration failed:", err);
    return null;
  }
}

/** Convert a base64 VAPID public key to a Uint8Array for the PushManager */
function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  return Uint8Array.from([...rawData].map((c) => c.charCodeAt(0)));
}

/**
 * Request browser notification permission and subscribe to Web Push.
 * @param userId  The current user's Supabase UUID — saved alongside the subscription.
 * @returns 'granted' | 'denied' | 'default'
 */
export async function requestPushPermission(userId: string): Promise<NotificationPermission> {
  if (!isPushSupported()) return "default";

  // Step 1 — request browser permission
  const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (permission !== "granted") return permission;

  try {
    // Step 2 — get/register SW
    const reg = await registerServiceWorker();
    if (!reg) return "default";

    // Wait for active SW
    await navigator.serviceWorker.ready;

    // Step 3 — subscribe to push
    const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    if (!vapidKey) {
      console.warn("[Loop Push] NEXT_PUBLIC_VAPID_PUBLIC_KEY not set");
      return "granted"; // permission granted but push won't work until key is set
    }

    const subscription = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidKey),
    });

    // Step 4 — save subscription to backend
    const { data: { session } } = await supabase.auth.getSession();
    if (!session || session.user.id !== userId) return permission;

    const response = await fetch("/api/push/subscribe/", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ subscription }),
    });

    if (!response.ok) throw new Error("Unable to register push subscription");
    console.log("[Loop Push] Subscribed successfully");
  } catch (err) {
    console.warn("[Loop Push] Subscription failed:", err);
  }

  return permission;
}

/** Unsubscribe this browser from Loop push notifications. */
export async function unsubscribeFromPush(): Promise<void> {
  if (!isPushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration(SW_PATH);
    if (!reg) return;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await sub.unsubscribe();
      console.log("[Loop Push] Unsubscribed");
    }
  } catch (err) {
    console.warn("[Loop Push] Unsubscribe failed:", err);
  }
}
