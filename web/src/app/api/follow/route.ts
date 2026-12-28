import { getRequestUser, isUuid, privateDatabaseError, privateJson, privateOptions } from "../../utils/privateApi";

export const OPTIONS = privateOptions;

export async function POST(request: Request) {
  try {
    const auth = await getRequestUser(request);
    if (!auth) return privateJson({ error: "Authentication required" }, 401);

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return privateJson({ error: "Invalid request" }, 400);
    const { supabase, userId } = auth;
    const { action, senderId, receiverId, requestId } = body;

    if (senderId !== undefined && senderId !== userId) {
      return privateJson({ error: "Forbidden" }, 403);
    }
    if (action === "incoming") {
      if (receiverId !== undefined && receiverId !== userId) return privateJson({ error: "Forbidden" }, 403);
      const { data, error } = await supabase.from("follow_requests").select("*")
        .eq("receiverId", userId).eq("status", "pending").order("createdAt", { ascending: false });
      if (error) return privateDatabaseError(error);
      return privateJson({ requests: data });
    }

    const byRequest = action === "accept" || action === "reject";
    const byTarget = action === "send" || action === "cancel" || action === "unfollow";
    if ((!byRequest && !byTarget) || !isUuid(byRequest ? requestId : receiverId)) {
      return privateJson({ error: "Invalid follow request action" }, 400);
    }

    const { data, error } = await supabase.rpc("loop_change_follow_request", {
      request_action: action,
      request_id: byRequest ? requestId : null,
      target_user_id: byTarget ? receiverId : null,
    });
    if (error) return privateDatabaseError(error);
    return byRequest && !data
      ? privateJson({ error: "Pending follow request not found" }, 404)
      : privateJson({ success: true, id: data });
  } catch {
    return privateJson({ error: "Unable to complete the request" }, 500);
  }
}
