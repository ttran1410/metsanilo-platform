import type { Review } from "./review-preview";

export const REJECTION_REASONS = { SPAM: "Spam", PROFANITY: "Bad language", UNRELATED: "Not about our berries", COMPETITOR: "From a competitor", OTHER: "Another reason" };
export type RejectionReason = keyof typeof REJECTION_REASONS;

export type ReviewSource = { key: string; labelEn: string };

/** Sends one change and never throws: it returns the data, or why it failed. */
export async function sendReview(method: "POST" | "PUT" | "PATCH" | "DELETE", body: Record<string, unknown> | string) {
  try {
    const response = await fetch(`/api/admin/reviews${typeof body === "string" ? `?id=${encodeURIComponent(body)}` : ""}`, typeof body === "string" ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const answer = await response.json().catch(() => null);
    if (response.ok && answer?.data) return { data: answer.data as Review };
    return { failure: String(answer?.message || "The server refused the change. Try again.") };
  } catch {
    return { failure: "The server could not be reached, so it is not known if the change was saved. Reload the page to check." };
  }
}

/** The shop can rename and delete its sources, and a review keeps the code of a deleted one. */
export function sourceName(code: string | null, sources: ReviewSource[]) {
  if (!code) return "Added by staff";
  if (code === "PUBLIC_FORM") return "The shop's form";
  const words = code.replaceAll("_", " ").toLowerCase();
  return sources.find(({ key }) => key === code)?.labelEn ?? words[0].toUpperCase() + words.slice(1);
}
