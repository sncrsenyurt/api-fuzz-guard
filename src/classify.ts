export type Outcome = "crash" | "accepted-invalid" | "rejected" | "transport" | "other";

export function classifyStatus(status: number): Outcome {
  if (!Number.isFinite(status) || status < 100 || status > 599) return "transport";
  if (status >= 500) return "crash";
  if (status >= 400) return "rejected";
  if (status >= 200 && status < 300) return "accepted-invalid";
  return "other";
}

export function isFinding(outcome: Outcome): boolean {
  return outcome === "crash" || outcome === "accepted-invalid";
}
