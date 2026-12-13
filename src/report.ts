import type { Outcome } from "./classify.js";
import { isFinding } from "./classify.js";

export interface ReportedCase {
  method: string;
  path: string;
  operationId?: string;
  target: string;
  kind: string;
  status: number;
  ms: number;
  outcome: Outcome;
  excerpt: string;
}

export interface ReportInput {
  spec: string;
  baseUrl: string;
  timeoutMs: number;
  maxCasesPerOp: number;
  seed?: number;
  findings: number;
  counts: Record<Outcome, number>;
  cases: ReportedCase[];
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatFindingsTable(cases: ReportedCase[]): string {
  const findings = cases.filter((item) => isFinding(item.outcome));
  const lines = ["findings"];
  if (findings.length === 0) {
    lines.push("none");
    return lines.join("\n");
  }

  let current = "";
  for (const item of findings) {
    const title = operationTitle(item);
    if (title !== current) {
      current = title;
      lines.push(title);
      lines.push(`  ${pad("target", 18)}${pad("kind", 18)}${pad("status", 8)}${pad("ms", 8)}outcome`);
    }
    lines.push(
      `  ${pad(item.target, 18)}${pad(item.kind, 18)}${pad(String(item.status), 8)}${pad(`${item.ms}ms`, 8)}${item.outcome}`,
    );
  }
  return lines.join("\n");
}

export function renderJson(input: ReportInput): string {
  const body: Record<string, unknown> = {
    spec: input.spec,
    baseUrl: input.baseUrl,
    timeoutMs: input.timeoutMs,
    maxCasesPerOp: input.maxCasesPerOp,
    findings: input.findings,
    counts: input.counts,
    operations: groupCases(input.cases).map((group) => ({
      method: group.method,
      path: group.path,
      ...(group.operationId ? { operationId: group.operationId } : {}),
      cases: group.cases.map((item) => ({
        target: item.target,
        kind: item.kind,
        status: item.status,
        ms: item.ms,
        outcome: item.outcome,
        excerpt: item.excerpt,
      })),
    })),
  };
  if (input.seed !== undefined) body.seed = input.seed;
  return `${JSON.stringify(body, null, 2)}\n`;
}

export function renderHtml(input: ReportInput): string {
  const groups = groupCases(input.cases);
  const sections = groups.map((group) => {
    const heading = group.operationId
      ? `${group.method} ${group.path}  ${group.operationId}`
      : `${group.method} ${group.path}`;
    const rows = group.cases
      .map((item) => {
        const mark = rowClass(item.outcome);
        return `<tr${mark ? ` class="${mark}"` : ""}><td>${escapeHtml(item.target)}</td><td>${escapeHtml(item.kind)}</td><td>${item.status}</td><td>${item.ms}</td><td>${escapeHtml(item.outcome)}</td><td>${escapeHtml(item.excerpt)}</td></tr>`;
      })
      .join("");
    return `<h2>${escapeHtml(heading)}</h2><table><thead><tr><th>target</th><th>kind</th><th>status</th><th>ms</th><th>outcome</th><th>excerpt</th></tr></thead><tbody>${rows}</tbody></table>`;
  });

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>api-fuzz-guard</title>
<style>
  body { font: 14px/1.45 ui-monospace, monospace; margin: 24px; color: #1c1c1c; background: #fff; }
  h1 { font-size: 18px; font-weight: 600; margin: 0 0 8px; }
  h2 { font-size: 15px; font-weight: 600; margin: 28px 0 8px; }
  p { margin: 4px 0; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border-bottom: 1px solid #ddd; text-align: left; padding: 4px 8px; vertical-align: top; }
  th { font-weight: 600; }
  .crash { color: #8a1c1c; }
  .accepted { color: #8a4b08; }
  .transport { color: #6b3fa0; }
</style>
</head>
<body>
<h1>api-fuzz-guard</h1>
<p>spec: ${escapeHtml(input.spec)}</p>
<p>base url: ${escapeHtml(input.baseUrl)}</p>
<p>findings: ${input.findings}</p>
<p>crash: ${input.counts.crash} accepted-invalid: ${input.counts["accepted-invalid"]} rejected: ${input.counts.rejected} transport: ${input.counts.transport}</p>
${sections.join("\n")}
</body>
</html>
`;
}

function groupCases(cases: ReportedCase[]): {
  method: string;
  path: string;
  operationId?: string;
  cases: ReportedCase[];
}[] {
  const groups: { method: string; path: string; operationId?: string; cases: ReportedCase[] }[] = [];
  const index = new Map<string, number>();
  for (const item of cases) {
    const key = `${item.method}\n${item.path}\n${item.operationId ?? ""}`;
    const at = index.get(key);
    if (at === undefined) {
      index.set(key, groups.length);
      groups.push({
        method: item.method,
        path: item.path,
        ...(item.operationId ? { operationId: item.operationId } : {}),
        cases: [item],
      });
      continue;
    }
    groups[at]?.cases.push(item);
  }
  return groups;
}

function operationTitle(item: ReportedCase): string {
  return item.operationId ? `${item.method} ${item.path}  ${item.operationId}` : `${item.method} ${item.path}`;
}

function pad(value: string, width: number): string {
  if (value.length >= width) return `${value}  `;
  return value.padEnd(width);
}

function rowClass(outcome: Outcome): string {
  if (outcome === "crash") return "crash";
  if (outcome === "accepted-invalid") return "accepted";
  if (outcome === "transport") return "transport";
  return "";
}
