import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Cache-Control": "no-store",
};

export function privateJson(data: object, status = 200) {
  return NextResponse.json(data, { status, headers: corsHeaders });
}

export function privateOptions() {
  return new NextResponse(null, { status: 204, headers: corsHeaders });
}

export async function getRequestUser(request: Request) {
  const match = request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i);
  if (!match) return null;

  const token = match[1];
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    }
  );
  const { data, error } = await supabase.auth.getUser(token);
  return error || !data.user ? null : { supabase, userId: data.user.id };
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value);
}

export function privateDatabaseError(error: { code: string }) {
  if (error.code === "42501") return privateJson({ error: "Forbidden" }, 403);
  if (error.code === "23503") return privateJson({ error: "User not found" }, 404);
  if (error.code === "22023") return privateJson({ error: "Invalid request" }, 400);
  console.error("Private data operation failed", error.code);
  return privateJson({ error: "Unable to complete the request" }, 500);
}
