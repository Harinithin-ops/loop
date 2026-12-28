import { createClient } from "@supabase/supabase-js";
import { getRequestUser, isUuid, privateJson, privateOptions } from "../../../utils/privateApi";

export const OPTIONS = privateOptions;

export async function POST(request: Request) {
  try {
    const auth = await getRequestUser(request);
    if (!auth) return privateJson({ error: "Sign in to view stories." }, 401);
    const body = await request.json().catch(() => null);
    if (!isUuid(body?.id)) return privateJson({ error: "Invalid story." }, 400);

    const { data, error } = await auth.supabase.from("stories")
      .select("mediaUrl, expiresAt, userId").eq("id", body.id).maybeSingle();
    if (error) return privateJson({ error: "Story is temporarily unavailable." }, 503);
    const seconds = Math.floor((Date.parse(data?.expiresAt) - Date.now()) / 1000);
    if (!data || !(seconds > 0)) return privateJson({ error: "Story expired or unavailable." }, 404);

    const path = data.mediaUrl;
    if (typeof path !== "string" || path.includes("..") || path.split("/")[0] !== data.userId) {
      return privateJson({ error: "Story media is unavailable." }, 404);
    }
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!key) return privateJson({ error: "Story media is temporarily unavailable." }, 503);
    const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, { auth: { persistSession: false } });
    const signed = await admin.storage.from("story-media").createSignedUrl(path, Math.min(seconds, 60));
    if (signed.error) return privateJson({ error: "Story media is temporarily unavailable." }, 503);
    return privateJson({ url: signed.data.signedUrl });
  } catch {
    return privateJson({ error: "Story is temporarily unavailable." }, 503);
  }
}
