import { aiRoute, infer } from "../../../utils/aiApi";
import { privateOptions } from "../../../utils/privateApi";

export const OPTIONS = privateOptions;
export const POST = aiRoute("text", 4000, async text => {
  const result = await infer("facebook/bart-large-mnli", {
    inputs: text,
    parameters: { candidate_labels: ["factual claim", "opinion", "prediction"] },
  });
  const response = Array.isArray(result) ? result[0] : result;
  const label = response?.labels?.[0];
  const score = response?.scores?.[0];
  if (typeof label !== "string" || typeof score !== "number" || score < 0 || score > 1) {
    throw new Error("Invalid provider response");
  }
  return {
    score: Math.round(score * 100),
    label,
    details: "Model classification only. No sources were checked.",
  };
});
