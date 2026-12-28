import { getRequestUser, privateJson } from "./privateApi";

const maxBodyBytes = 24_000;

export function aiRoute(
  field: "topic" | "text",
  maxLength: number,
  handle: (input: string, body: Record<string, unknown>) => Promise<object | null>
) {
  return async function POST(request: Request) {
    try {
      const auth = await getRequestUser(request);
      if (!auth) return privateJson({ error: "Sign in to use AI Studio." }, 401);

      const chunks: Uint8Array[] = [];
      const reader = request.body?.getReader();
      let size = 0;
      if (!reader) return privateJson({ error: "A JSON request is required." }, 400);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBodyBytes) {
          await reader.cancel();
          return privateJson({ error: "Request is too large." }, 413);
        }
        chunks.push(value);
      }
      let body: Record<string, unknown> | null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return privateJson({ error: "Invalid JSON." }, 400);
      }
      const input = body?.[field];
      if (!body || typeof input !== "string" || !input.trim() || input.length > maxLength) {
        return privateJson({ error: `Enter up to ${maxLength} characters.` }, 400);
      }
      const { data: allowed, error } = await auth.supabase.rpc("loop_take_ai_slot");
      if (error) return privateJson({ error: "AI Studio is temporarily unavailable." }, 503);
      if (!allowed) return privateJson({ error: "AI limit reached. Try again in a minute." }, 429);

      const result = await handle(input.trim(), body);
      return result ? privateJson({ ...result, source: "model" }) : privateJson({ error: "Invalid AI settings." }, 400);
    } catch {
      return privateJson({ error: "AI Studio is temporarily unavailable." }, 503);
    }
  };
}

export async function infer(model: string, body: object) {
  const apiKey = process.env.HUGGINGFACE_API_KEY;
  if (!apiKey || apiKey.startsWith("your_")) throw new Error("Provider unavailable");
  const response = await fetch(`https://router.huggingface.co/hf-inference/models/${model}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Provider unavailable");
  return response.json();
}
