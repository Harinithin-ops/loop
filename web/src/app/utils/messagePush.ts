import { createClient } from "@supabase/supabase-js";
import webPush from "web-push";

export async function sendMessagePush(receiverId: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!url || !key || !publicKey || !privateKey) return;

  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: subscriptions, error } = await supabase.from("push_subscriptions")
    .select("id, endpoint, p256dh, auth").eq("user_id", receiverId).eq("verified", true).order("created_at", { ascending: false }).limit(5);
  if (error) throw error;

  if (!subscriptions.length) return;
  const { data: allowed, error: limitError } = await supabase.rpc("loop_take_push_delivery_slot", {
    recipient: receiverId,
  });
  if (limitError || !allowed) return;

  const payload = JSON.stringify({ title: "Loop", body: "You have a new message", url: "/messages" });
  await Promise.allSettled(subscriptions.map(async (subscription) => {
    try {
      await webPush.sendNotification({
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      }, payload, {
        timeout: 2000,
        vapidDetails: {
          subject: process.env.VAPID_SUBJECT || "mailto:admin@loop.app",
          publicKey,
          privateKey,
        },
      });
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await supabase.from("push_subscriptions").delete().eq("id", subscription.id);
      }
    }
  }));
}
