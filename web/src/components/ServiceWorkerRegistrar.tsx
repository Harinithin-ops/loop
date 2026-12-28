"use client";

import { useEffect } from "react";
import { getNotificationPermission, isPushSupported, registerServiceWorker, requestPushPermission } from "@/app/utils/pushService";
import { supabase } from "@/app/utils/supabase";

export default function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (!isPushSupported() || !window.isSecureContext) return;
    let active = true;

    const restoreSubscription = async () => {
      if (getNotificationPermission() !== "granted") return;
      const { data: { session } } = await supabase.auth.getSession();
      if (active && session) await requestPushPermission(session.user.id);
    };
    const onWorkerMessage = (event: MessageEvent) => {
      if (event.data?.type === "loop_push_subscription_changed") void restoreSubscription();
    };

    void registerServiceWorker();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN") {
        setTimeout(() => { if (active) void restoreSubscription(); }, 0);
      }
    });
    navigator.serviceWorker.addEventListener("message", onWorkerMessage);

    return () => {
      active = false;
      subscription.unsubscribe();
      navigator.serviceWorker.removeEventListener("message", onWorkerMessage);
    };
  }, []);

  return null;
}
