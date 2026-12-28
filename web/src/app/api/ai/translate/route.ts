import { aiRoute, infer } from "../../../utils/aiApi";
import { privateOptions } from "../../../utils/privateApi";

export const OPTIONS = privateOptions;
export const POST = aiRoute("text", 4000, async (text, { targetLang }) => {
  if (targetLang !== "Spanish" && targetLang !== "French") return null;
  const model = targetLang === "Spanish" ? "Helsinki-NLP/opus-mt-en-es" : "Helsinki-NLP/opus-mt-en-fr";
  const result = await infer(model, { inputs: text });
  const translatedText = result?.[0]?.translation_text;
  if (typeof translatedText !== "string" || !translatedText.trim()) throw new Error("Invalid provider response");
  return { translatedText };
});
