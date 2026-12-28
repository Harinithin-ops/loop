import { after } from "next/server";
import { getRequestUser, isUuid, privateDatabaseError, privateJson, privateOptions } from "../../utils/privateApi";
import { sendMessagePush } from "../../utils/messagePush";

export const OPTIONS = privateOptions;

export async function POST(request: Request) {
  try {
    const auth = await getRequestUser(request);
    if (!auth) return privateJson({ error: "Authentication required" }, 401);

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return privateJson({ error: "Invalid request" }, 400);
    const { supabase, userId } = auth;

    switch (body.action) {
      case "send": {
        if (body.senderId !== undefined && body.senderId !== userId) {
          return privateJson({ error: "Forbidden" }, 403);
        }
        if (!isUuid(body.receiverId) || typeof body.content !== "string" || !body.content.trim() || body.content.length > 4000) {
          return privateJson({ error: "A recipient and message are required" }, 400);
        }
        const { data, error } = await supabase.from("messages")
          .insert({ senderId: userId, receiverId: body.receiverId, content: body.content })
          .select("id, senderId, receiverId, content, createdAt, isRead, status").single();
        if (error) return privateDatabaseError(error);

        after(async () => {
          try {
            await sendMessagePush(data.receiverId);
          } catch {
            console.warn("Could not deliver message push notification");
          }
        });
        return privateJson({ data });
      }

      case "get": {
        if (body.userId !== undefined && body.userId !== userId) {
          return privateJson({ error: "Forbidden" }, 403);
        }
        if (!isUuid(body.otherId)) return privateJson({ error: "A conversation partner is required" }, 400);

        const { data, error } = await supabase.from("messages").select("id, senderId, receiverId, content, createdAt, isRead, status")
          .or(`and(senderId.eq.${userId},receiverId.eq.${body.otherId}),and(senderId.eq.${body.otherId},receiverId.eq.${userId})`)
          .order("createdAt");
        if (error) return privateDatabaseError(error);
        return privateJson({ messages: data });
      }

      case "update_status": {
        if (body.receiverId !== undefined && body.receiverId !== userId) {
          return privateJson({ error: "Forbidden" }, 403);
        }
        const single = isUuid(body.messageId);
        if (
          (body.messageId !== undefined && !single) ||
          (!single && !isUuid(body.chatUserId)) ||
          (body.status !== "read" && (body.status !== "delivered" || !single))
        ) {
          return privateJson({ error: "Invalid receipt" }, 400);
        }

        const { data, error } = await supabase.rpc("loop_message_receipt", {
          receipt_status: body.status,
          message_id: single ? body.messageId : null,
          chat_user_id: single ? null : body.chatUserId,
        });
        if (error) return privateDatabaseError(error);
        return single && !data
          ? privateJson({ error: "Message not found" }, 404)
          : privateJson({ success: true });
      }

      default:
        return privateJson({ error: "Unknown action" }, 400);
    }
  } catch {
    return privateJson({ error: "Unable to complete the request" }, 500);
  }
}
