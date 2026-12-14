import { collectSlots } from "./buildCases.js";
import type { Operation, Schema } from "./operations.js";

export const CONSTRAINTS = [
  "minLength",
  "maxLength",
  "minimum",
  "maximum",
  "enum",
  "required",
  "format",
  "type",
] as const;

export type ConstraintName = (typeof CONSTRAINTS)[number];

export function exercisedConstraints(
  operation: Operation,
  cases: { target: string; kind: string }[],
): ConstraintName[] {
  const slots = collectSlots(operation);
  const hit = new Set<ConstraintName>();
  for (const fuzz of cases) {
    const slot = slots.find((item) => item.target === fuzz.target && item.kind === fuzz.kind);
    for (const name of constraintsHit(slot?.schema, fuzz.kind)) hit.add(name);
  }
  return CONSTRAINTS.filter((name) => hit.has(name));
}

function constraintsHit(schema: Schema | undefined, kind: string): ConstraintName[] {
  const names: ConstraintName[] = [];
  if (kind === "empty string" && typeof schema?.minLength === "number") names.push("minLength");
  if (kind === "very long text" && typeof schema?.maxLength === "number") names.push("maxLength");
  if (kind === "negative number" && hasMinimum(schema)) names.push("minimum");
  if (kind === "overflow number" && hasMaximum(schema)) names.push("maximum");
  if (kind === "invalid enum" && (schema?.enum?.length ?? 0) > 0) names.push("enum");
  if (kind === "missing required") names.push("required");
  if (kind === "bad format" && schema?.format) names.push("format");
  if (kind === "wrong type" && declaresType(schema)) names.push("type");
  return names;
}

function hasMinimum(schema: Schema | undefined): boolean {
  if (!schema) return false;
  if (typeof schema.minimum === "number") return true;
  return typeof schema.exclusiveMinimum === "number";
}

function hasMaximum(schema: Schema | undefined): boolean {
  if (!schema) return false;
  if (typeof schema.maximum === "number") return true;
  return typeof schema.exclusiveMaximum === "number";
}

function declaresType(schema: Schema | undefined): boolean {
  if (!schema) return false;
  if (schema.type !== undefined) return true;
  if (schema.properties && Object.keys(schema.properties).length > 0) return true;
  if (schema.items) return true;
  return false;
}
