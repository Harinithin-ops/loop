import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/**
 * POST /api/push/send
 * Body: { receiverId: string, title: string, body: string, url?: string }
 *
 * Looks up all push subscriptions for `receiverId` and delivers a Web Push
 * notification to each one using the `web-push` library.
 *
 * Called internally by the app after a new message is saved.
 */
export async function POST(req: NextRequest) {
  try {
    const { receiverId, title, body, url } = (await req.json()) as {
      receiverId: string;
      title: string;
      body: string;
      url?: string;
    };

    if (!receiverId || !title || !body) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    // Fetch all subscriptions for this user
    const { data: subs, error: fetchError } = await supabaseAdmin
      .from("push_subscriptions")
      .select("endpoint, p256dh, auth")
      .eq("user_id", receiverId);

    if (fetchError) {
      console.error("[Push Send] Supabase fetch error:", fetchError.message);
      return NextResponse.json({ error: fetchError.message }, { status: 500 });
    }

    if (!subs || subs.length === 0) {
      // No subscriptions — user hasn't granted permission, just skip silently
      return NextResponse.json({ success: true, sent: 0 });
    }

    // Dynamically import web-push to avoid issues if not yet installed
    let webpush: any;
    try {
      webpush = await import("web-push");
    } catch {
      console.warn("[Push Send] web-push module not installed. Run: npm install web-push");
      return NextResponse.json({ success: false, error: "web-push not installed" }, { status: 503 });
    }

    const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;
    const vapidSubject = process.env.VAPID_SUBJECT || "mailto:admin@loop.app";

    if (!vapidPublicKey || !vapidPrivateKey) {
      console.warn("[Push Send] VAPID keys not configured in environment variables.");
      return NextResponse.json({ success: false, error: "VAPID keys not configured" }, { status: 503 });
    }

    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

    const payload = JSON.stringify({
      title,
      body,
      icon: "/icons/icon-192x192.png",
      url: url || "/messages",
    });

    const staleEndpoints: string[] = [];
    const results = await Promise.allSettled(
      subs.map((sub) =>
        webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload
        )
      )
    );

    // Clean up expired / invalid subscriptions (HTTP 404 / 410)
    results.forEach((result, i) => {
      if (result.status === "rejected") {
        const statusCode = result.reason?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          staleEndpoints.push(subs[i].endpoint);
        }
        console.warn("[Push Send] Failed to send to subscription:", result.reason?.message);
      }
    });

    if (staleEndpoints.length > 0) {
      await supabaseAdmin
        .from("push_subscriptions")
        .delete()
        .in("endpoint", staleEndpoints);
    }

    const sentCount = results.filter((r) => r.status === "fulfilled").length;
    return NextResponse.json({ success: true, sent: sentCount });
  } catch (err: any) {
    console.error("[Push Send] Unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
