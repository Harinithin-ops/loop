import { aiRoute, infer } from "../../../utils/aiApi";
import { privateOptions } from "../../../utils/privateApi";

export const OPTIONS = privateOptions;
export const POST = aiRoute("topic", 500, async (topic, { tone = "Hype" }) => {
  if (tone !== "Cyberpunk" && tone !== "Minimalist" && tone !== "Hype") return null;
  const result = await infer("mistralai/Mistral-7B-Instruct-v0.2", {
    inputs: `[INST] Write three short ${tone} social media captions about ${JSON.stringify(topic)}. Return a numbered list. [/INST]`,
    parameters: { max_new_tokens: 256, temperature: 0.85, return_full_text: false },
  });
  const text = result?.[0]?.generated_text;
  if (typeof text !== "string") throw new Error("Invalid provider response");
  const captions = text.split("\n").map(line => line.replace(/^\d+[.)]\s*/, "").trim()).filter(Boolean).slice(0, 3);
  if (!captions.length) throw new Error("Empty provider response");
  return { captions };
});
