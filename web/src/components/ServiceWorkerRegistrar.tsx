"use client";

import { useEffect } from "react";
import { registerServiceWorker } from "@/app/utils/pushService";

/**
 * ServiceWorkerRegistrar
 * A zero-render client component that registers the Loop service worker
 * (/sw.js) on mount so Web Push notifications are available site-wide.
 * Placed in layout.tsx so it runs on every page load.
 */
export default function ServiceWorkerRegistrar() {
  useEffect(() => {
    // Only register in production-like environments (HTTPS or localhost)
    if (typeof window === "undefined") return;
    const proto = window.location.protocol;
    const host = window.location.hostname;
    const isLocalhost = host === "localhost" || host === "127.0.0.1";
    const isHttps = proto === "https:";
    if (!isLocalhost && !isHttps) return; // Skip capacitor:// / file:// WebViews

    registerServiceWorker().catch(() => {
      // Non-critical — app works fine without SW
    });
  }, []);

  return null; // renders nothing
}
