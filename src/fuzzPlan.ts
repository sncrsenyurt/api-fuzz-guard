import { buildCases, collectSlots, formatCase } from "./buildCases.js";
import type { Operation } from "./operations.js";

export interface PlannedInput {
  target: string;
  inputs: string[];
}

export interface DryRunInfo {
  spec: string;
  baseUrl: string;
  timeoutMs: number;
  maxCasesPerOp: number;
  seed?: number;
  headers: { name: string; value: string }[];
  only?: string[];
  skip?: string[];
}

export function planOperation(operation: Operation): PlannedInput[] {
  const grouped = new Map<string, string[]>();
  for (const slot of collectSlots(operation)) {
    const list = grouped.get(slot.target) ?? [];
    list.push(slot.kind);
    grouped.set(slot.target, list);
  }
  return [...grouped].map(([target, inputs]) => ({ target, inputs }));
}

export function formatDryRun(operations: Operation[], info: DryRunInfo): string {
  const lines = [
    `spec: ${info.spec}`,
    `base url: ${info.baseUrl}`,
    `timeout: ${info.timeoutMs}`,
    `max cases per op: ${info.maxCasesPerOp}`,
  ];
  if (info.seed !== undefined) lines.push(`seed: ${info.seed}`);
  if (info.only && info.only.length > 0) lines.push(`only: ${info.only.join(", ")}`);
  if (info.skip && info.skip.length > 0) lines.push(`skip: ${info.skip.join(", ")}`);
  for (const header of info.headers) {
    lines.push(`header ${header.name}: ${header.value}`);
  }
  lines.push("");

  if (operations.length === 0) {
    lines.push("no operations");
    return `${lines.join("\n")}\n`;
  }

  operations.forEach((operation, index) => {
    if (index > 0) lines.push("");
    const id = operation.operationId ? `  ${operation.operationId}` : "";
    lines.push(`${operation.method.toUpperCase()} ${operation.path}${id}`);
    const built = buildCases(operation, {
      seed: info.seed ?? 0,
      maxCases: info.maxCasesPerOp,
    });
    if (built.total === 0) {
      lines.push("  nothing to fuzz");
      return;
    }
    if (built.cases.length < built.total) {
      lines.push(`  ${built.cases.length} of ${built.total} cases`);
    }
    for (const item of built.cases) {
      lines.push(`  ${formatCase(item)}`);
    }
  });

  return `${lines.join("\n")}\n`;
}
