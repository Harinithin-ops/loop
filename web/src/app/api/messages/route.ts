import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

// CORS Headers configuration
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, x-client-info, apikey",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: corsHeaders });
}

function jsonResponse(data: any, status = 200) {
  return NextResponse.json(data, { status, headers: corsHeaders });
}

let supabaseAdminInstance: any = null;
function getSupabaseAdmin() {
  if (!supabaseAdminInstance) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url) {
      throw new Error("NEXT_PUBLIC_SUPABASE_URL is not configured.");
    }
    if (!key) {
      throw new Error("Neither SUPABASE_SERVICE_ROLE_KEY nor NEXT_PUBLIC_SUPABASE_ANON_KEY is configured.");
    }
    supabaseAdminInstance = createClient(url, key);
  }
  return supabaseAdminInstance;
}

export async function GET(req: NextRequest) {
  try {
    const admin = getSupabaseAdmin();
    const { data: messagesSample, error: msgError } = await admin
      .from("messages")
      .select("*")
      .limit(1);

    return jsonResponse({
      status: "ok",
      messagesTableExists: !msgError,
      messagesTableError: msgError ? { message: msgError.message, code: msgError.code } : null,
      columns: messagesSample && messagesSample.length > 0 ? Object.keys(messagesSample[0]) : (messagesSample ? "Empty table" : null)
    });
  } catch (err: any) {
    return jsonResponse({ status: "error", message: err.message }, 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action, senderId, receiverId, content, userId, otherId } = body;

    // Log request parameters
    try {
      const fs = require("fs");
      const logData = {
        timestamp: new Date().toISOString(),
        action,
        senderId,
        receiverId,
        content,
        userId,
        otherId,
        rawBody: body
      };
      fs.writeFileSync("d:\\companyprojec\\tasks\\social_media_app\\scratch\\api_post_debug.json", JSON.stringify(logData, null, 2));
    } catch (logErr) {}

    if (!action) {
      return jsonResponse({ error: "Missing action" }, 400);
    }

    if (action === "send") {
      if (!senderId || !receiverId || !content) {
        return jsonResponse({ error: "Missing senderId, receiverId, or content" }, 400);
      }

      // Try inserting with camelCase columns (database schema state)
      const insertPayload: Record<string, any> = {
        senderId: senderId,
        receiverId: receiverId,
        content,
      };

      let { data, error } = await getSupabaseAdmin()
        .from("messages")
        .insert(insertPayload)
        .select()
        .single();

      // Fallback to snake_case if camelCase fails
      if (error && (error.message.includes("senderId") || error.message.includes("receiverId") || error.code === "42703")) {
        console.warn("[Messages API] camelCase insert failed, trying snake_case fallback...");
        const snakePayload = {
          sender_id: senderId,
          receiver_id: receiverId,
          content,
        };
        const fallbackResult = await getSupabaseAdmin()
          .from("messages")
          .insert(snakePayload)
          .select()
          .single();
        data = fallbackResult.data;
        error = fallbackResult.error;
      }

      // Log the insert outcome
      try {
        const fs = require("fs");
        const logContent = fs.readFileSync("d:\\companyprojec\\tasks\\social_media_app\\scratch\\api_post_debug.json", "utf8");
        const currentLog = JSON.parse(logContent);
        currentLog.insertResult = {
          success: !error,
          error: error ? { message: error.message, code: error.code } : null,
          data
        };
        fs.writeFileSync("d:\\companyprojec\\tasks\\social_media_app\\scratch\\api_post_debug.json", JSON.stringify(currentLog, null, 2));
      } catch (logErr) {}

      if (error) {
        console.error("[Messages API] Admin message send failed:", {
          message: error.message,
          code: error.code,
          hint: error.hint,
          details: error.details,
        });
        return jsonResponse({ error: error.message, code: error.code, hint: error.hint }, 500);
      }

      return jsonResponse({ message: "Message sent successfully", data });
    }

    if (action === "get") {
      if (!userId || !otherId) {
        return jsonResponse({ error: "Missing userId or otherId" }, 400);
      }

      // Try camelCase query first
      let sentResult = await getSupabaseAdmin()
        .from("messages")
        .select("*")
        .eq("senderId", userId)
        .eq("receiverId", otherId)
        .order("createdAt", { ascending: true });

      let receivedResult = await getSupabaseAdmin()
        .from("messages")
        .select("*")
        .eq("senderId", otherId)
        .eq("receiverId", userId)
        .order("createdAt", { ascending: true });

      // Fallback to snake_case if query fails
      if (sentResult.error || receivedResult.error) {
        console.warn("[Messages API] camelCase fetch failed, trying snake_case query...");
        const [sentSnake, receivedSnake] = await Promise.all([
          getSupabaseAdmin()
            .from("messages")
            .select("*")
            .eq("sender_id", userId)
            .eq("receiver_id", otherId)
            .order("created_at", { ascending: true }),
          getSupabaseAdmin()
            .from("messages")
            .select("*")
            .eq("sender_id", otherId)
            .eq("receiver_id", userId)
            .order("created_at", { ascending: true }),
        ]);
        sentResult = sentSnake;
        receivedResult = receivedSnake;
      }

      const allMessages = [
        ...(sentResult.data || []),
        ...(receivedResult.data || []),
      ].sort((a, b) => {
        const timeA = a.createdAt ? new Date(a.createdAt).getTime() : (a.created_at ? new Date(a.created_at).getTime() : 0);
        const timeB = b.createdAt ? new Date(b.createdAt).getTime() : (b.created_at ? new Date(b.created_at).getTime() : 0);
        return timeA - timeB;
      });

      return jsonResponse({ messages: allMessages });
    }

    if (action === "update_status") {
      const { messageId, status, chatUserId, receiverId: bulkReceiverId } = body;
      if (!status) {
        return jsonResponse({ error: "Missing status" }, 400);
      }

      const validStatuses = ["sending", "sent", "delivered", "read"];
      if (!validStatuses.includes(status)) {
        return jsonResponse({ error: "Invalid status value" }, 400);
      }

      // Handle status update fields gracefully
      try {
        if (messageId) {
          // Single message update (try camelCase)
          const { error } = await getSupabaseAdmin()
            .from("messages")
            .update({ isRead: status === "read", status })
            .eq("id", messageId);
          if (error) {
            // Fallback: try updating only isRead (camelCase)
            await getSupabaseAdmin().from("messages").update({ isRead: status === "read" }).eq("id", messageId).catch(() => {});
            // Fallback: try updating is_read/status (snake_case)
            await getSupabaseAdmin().from("messages").update({ is_read: status === "read", status }).eq("id", messageId).catch(() => {});
          }
        } else if (chatUserId && bulkReceiverId) {
          // Bulk update (try camelCase)
          const { error } = await getSupabaseAdmin()
            .from("messages")
            .update({ isRead: status === "read", status })
            .eq("senderId", chatUserId)
            .eq("receiverId", bulkReceiverId);
          if (error) {
            // Fallback: try updating only isRead (camelCase)
            await getSupabaseAdmin().from("messages").update({ isRead: status === "read" })
              .eq("senderId", chatUserId).eq("receiverId", bulkReceiverId).catch(() => {});
            // Fallback: try updating is_read/status (snake_case)
            await getSupabaseAdmin().from("messages").update({ is_read: status === "read", status })
              .eq("sender_id", chatUserId).eq("receiver_id", bulkReceiverId).catch(() => {});
          }
        } else {
          return jsonResponse({ error: "Missing messageId or chatUserId+receiverId" }, 400);
        }
      } catch (err: any) {
        console.error("[Messages API] update_status error:", err.message);
        return jsonResponse({ error: err.message }, 500);
      }

      return jsonResponse({ success: true });
    }

    return jsonResponse({ error: "Unknown action" }, 400);
  } catch (err: any) {
    console.error("[Messages API] Route error:", err);
    return jsonResponse({ error: err.message || "Internal server error" }, 500);
  }
}
