import { getRequestUser, privateDatabaseError, privateJson, privateOptions } from "../../../utils/privateApi";

export const OPTIONS = privateOptions;

export async function POST(request: Request) {
  try {
    const auth = await getRequestUser(request);
    if (!auth) return privateJson({ error: "Authentication required" }, 401);

    const body = await request.json().catch(() => null);
    if (body?.userId !== undefined && body.userId !== auth.userId) {
      return privateJson({ error: "Forbidden" }, 403);
    }

    const subscription = body?.subscription;
    if (
      typeof subscription?.endpoint !== "string" ||
      typeof subscription.keys?.p256dh !== "string" ||
      typeof subscription.keys?.auth !== "string"
    ) return privateJson({ error: "Invalid subscription" }, 400);

    const { error } = await auth.supabase.rpc("loop_register_push_subscription", {
      subscription_endpoint: subscription.endpoint,
      subscription_p256dh: subscription.keys.p256dh,
      subscription_auth: subscription.keys.auth,
    });
    if (error) return privateDatabaseError(error);
    return privateJson({ success: true });
  } catch {
    return privateJson({ error: "Unable to save the subscription" }, 500);
  }
}
