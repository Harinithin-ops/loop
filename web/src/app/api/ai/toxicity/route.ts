import { aiRoute, infer } from "../../../utils/aiApi";
import { privateOptions } from "../../../utils/privateApi";

export const OPTIONS = privateOptions;
export const POST = aiRoute("text", 4000, async text => {
  const result = await infer("unitary/toxic-bert", { inputs: text });
  const predictions: { label: string; score: number }[] = Array.isArray(result?.[0]) ? result[0] : result;
  const toxicity = Array.isArray(predictions)
    ? predictions.find(prediction => prediction.label?.toLowerCase() === "toxic")?.score
    : undefined;
  if (typeof toxicity !== "number" || toxicity < 0 || toxicity > 1) throw new Error("Invalid provider response");
  const score = Math.round(toxicity * 100);
  return { score, label: "Model toxicity estimate" };
});
