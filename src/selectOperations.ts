import type { Operation } from "./operations.js";

export function selectOperations(operations: Operation[], only: string[], skip: string[]): Operation[] {
  const wanted = clean(only);
  const blocked = clean(skip);
  let chosen = operations;
  if (wanted.length > 0) {
    chosen = operations.filter((operation) => wanted.some((token) => operationMatches(operation, token)));
    if (chosen.length === 0) throw new Error("no operation matched --only");
  }
  if (blocked.length === 0) return chosen;
  return chosen.filter((operation) => !blocked.some((token) => operationMatches(operation, token)));
}

export function operationMatches(operation: Operation, token: string): boolean {
  const text = token.trim();
  if (!text) return false;
  if (operation.operationId === text) return true;
  const parts = text.split(/\s+/);
  if (parts.length !== 2) return false;
  const method = parts[0] ?? "";
  const path = parts[1] ?? "";
  return method.toUpperCase() === operation.method.toUpperCase() && path === operation.path;
}

function clean(tokens: string[]): string[] {
  return tokens.map((token) => token.trim()).filter((token) => token.length > 0);
}
