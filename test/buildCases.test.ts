import { describe, expect, it } from "vitest";
import { buildCases, formatCase } from "../src/buildCases.js";
import type { Operation, Schema } from "../src/operations.js";

function op(partial: Partial<Operation> & Pick<Operation, "parameters">): Operation {
  return {
    method: partial.method ?? "post",
    path: partial.path ?? "/things",
    parameters: partial.parameters,
    ...(partial.operationId ? { operationId: partial.operationId } : {}),
    ...(partial.body ? { body: partial.body } : {}),
  };
}

function find(operation: Operation, target: string, kind: string, seed = 0, maxCases = 80) {
  const built = buildCases(operation, { seed, maxCases });
  const found = built.cases.find((item) => item.target === target && item.kind === kind);
  expect(found, `${target} ${kind}`).toBeDefined();
  return found!;
}

describe("buildCases", () => {
  const sample = op({
    method: "post",
    path: "/things/{id}",
    operationId: "addThing",
    parameters: [
      { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid", maxLength: 8 } },
      { name: "limit", in: "query", schema: { type: "integer", minimum: 0, maximum: 10, format: "int32" } },
      { name: "sort", in: "query", schema: { type: "string", enum: ["asc", "desc"] } },
      { name: "notify", in: "header", schema: { type: "boolean" } },
      { name: "session", in: "cookie", required: true, schema: { type: "string", format: "email" } },
    ],
    body: {
      required: true,
      contentType: "application/json",
      schema: {
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string" },
          age: { type: "integer" },
          tag: {
            type: "object",
            properties: { label: { type: "string", format: "email" } },
          },
          tags: { type: "array", items: { type: "string" } },
        },
      },
    },
  });

  it("covers path, query, header, cookie, and body", () => {
    const { cases } = buildCases(sample, { seed: 1, maxCases: 80 });
    const targets = cases.map((item) => item.target);
    expect(targets.some((target) => target.startsWith("path "))).toBe(true);
    expect(targets.some((target) => target.startsWith("query "))).toBe(true);
    expect(targets.some((target) => target.startsWith("header "))).toBe(true);
    expect(targets.some((target) => target.startsWith("cookie "))).toBe(true);
    expect(targets.some((target) => target === "body" || target.startsWith("body."))).toBe(true);
  });

  it("builds an empty string and a string past maxLength", () => {
    const empty = find(sample, "path id", "empty string");
    expect(empty.value).toBe("");
    const long = find(sample, "path id", "very long text");
    expect(long.value).toEqual(expect.any(String));
    expect((long.value as string).length).toBe(9);
    expect(long.value).toMatch(/^(.)\1+$/);
  });

  it("uses 4096 chars when the schema has no maxLength", () => {
    const long = find(sample, "body.name", "very long text");
    expect((long.value as string).length).toBe(4096);
    expect(formatCase(long)).toContain("(4096 chars)");
    expect(formatCase(long).length).toBeLessThan(120);
  });

  it("sends a negative under the minimum and one past the maximum", () => {
    expect(find(sample, "query limit", "negative number").value).toBe(-1);
    expect(find(sample, "query limit", "overflow number").value).toBe(11);
  });

  it("overflows int32 and int64 when there is no maximum", () => {
    const ints = op({
      path: "/nums",
      parameters: [
        { name: "a", in: "query", schema: { type: "integer", format: "int32" } },
        { name: "b", in: "query", schema: { type: "integer", format: "int64" } },
        { name: "c", in: "query", schema: { type: "number", minimum: 1.5, maximum: 2.5 } },
      ],
    });
    expect(find(ints, "query a", "overflow number").value).toBe(2147483648);
    expect(find(ints, "query b", "overflow number").value).toBe(1e19);
    expect(find(ints, "query c", "overflow number").value).toBe(3);
    const negative = find(ints, "query c", "negative number").value as number;
    expect(negative).toBeLessThan(0);
  });

  it("goes below a negative minimum", () => {
    const ints = op({
      path: "/floor",
      parameters: [{ name: "n", in: "query", schema: { type: "integer", minimum: -5, exclusiveMinimum: true } }],
    });
    expect(find(ints, "query n", "negative number").value).toBe(-6);
  });

  it("picks a value of the wrong type", () => {
    const wrong = find(sample, "query limit", "wrong type");
    expect(typeof wrong.value === "number" && Number.isInteger(wrong.value)).toBe(false);
    const flag = find(sample, "header notify", "wrong type");
    expect(typeof flag.value).not.toBe("boolean");
    const body = find(sample, "body", "wrong type");
    const isObject = !!body.value && typeof body.value === "object" && !Array.isArray(body.value);
    expect(isObject).toBe(false);
  });

  it("omits required fields and still omits a path param", () => {
    expect(find(sample, "path id", "missing required")).toMatchObject({ omit: true });
    expect(find(sample, "path id", "missing required").value).toBeUndefined();
    expect(find(sample, "body", "missing required")).toMatchObject({ omit: true });
    expect(find(sample, "body.name", "missing required")).toMatchObject({ omit: true });
    const { cases } = buildCases(sample, { seed: 0, maxCases: 80 });
    expect(cases.some((item) => item.target === "body.age" && item.kind === "missing required")).toBe(false);
    expect(cases.some((item) => item.target === "query limit" && item.kind === "missing required")).toBe(false);
  });

  it("adds a property the schema does not declare", () => {
    const extra = find(sample, "body", "extra property").value as Record<string, unknown>;
    const keys = Object.keys(extra);
    expect(keys).toHaveLength(1);
    expect(["name", "age", "tag", "tags"]).not.toContain(keys[0]);
    const reserved = op({
      path: "/reserved",
      parameters: [],
      body: {
        required: false,
        contentType: "application/json",
        schema: {
          type: "object",
          properties: { extra: { type: "string" }, unknown: { type: "string" }, other: { type: "string" } },
        },
      },
    });
    const again = find(reserved, "body", "extra property", 2).value as Record<string, unknown>;
    expect(Object.keys(again)[0]?.endsWith("_")).toBe(true);
  });

  it("picks an enum value that is not allowed", () => {
    const value = find(sample, "query sort", "invalid enum").value;
    expect(["asc", "desc"]).not.toContain(value);
    const numbers = op({
      path: "/rank",
      parameters: [{ name: "rank", in: "query", schema: { type: "integer", enum: [1, 2, 3] } }],
    });
    const rank = find(numbers, "query rank", "invalid enum").value;
    expect([1, 2, 3]).not.toContain(rank);
  });

  it("builds a bad format string", () => {
    const uuid = find(sample, "path id", "bad format").value as string;
    expect(uuid).not.toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    const email = find(sample, "cookie session", "bad format").value as string;
    expect(email).not.toMatch(/^[^\s@]+@[^\s@]+\.[^\s@]+$/);
    const label = find(sample, "body.tag.label", "bad format").value as string;
    expect(label).not.toMatch(/^[^\s@]+@[^\s@]+\.[^\s@]+$/);
  });

  it.each(["date", "date-time", "uri", "ipv4", "hostname"] as const)("rejects a bad %s", (format) => {
    const operation = op({
      path: `/${format}`,
      parameters: [{ name: "q", in: "query", schema: { type: "string", format } }],
    });
    const value = find(operation, "query q", "bad format").value as string;
    expect(value.length).toBeGreaterThan(0);
    if (format === "date") expect(isRealDate(value)).toBe(false);
    if (format === "date-time") expect(isRealDateTime(value)).toBe(false);
    if (format === "uri") expect(() => new URL(value)).toThrow();
    if (format === "ipv4") expect(isIpv4(value)).toBe(false);
    if (format === "hostname") expect(value).not.toMatch(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/);
  });

  it("walks array items and merged allOf fields", () => {
    const item = find(sample, "body.tags[]", "empty string");
    expect(item.value).toBe("");
    const merged = op({
      path: "/merged",
      parameters: [],
      body: {
        required: true,
        contentType: "application/json",
        schema: {
          allOf: [
            {
              type: "object",
              required: ["name"],
              properties: { name: { type: "string", format: "email" } },
            },
            { type: "object", properties: { age: { type: "integer", minimum: 0, maximum: 10 } } },
          ],
        },
      },
    });
    expect(find(merged, "body.name", "missing required").omit).toBe(true);
    expect(find(merged, "body.age", "negative number").value).toBe(-1);
    expect(find(merged, "body.age", "overflow number").value).toBe(11);
    expect(find(merged, "body.name", "bad format").value).not.toMatch(/^[^\s@]+@[^\s@]+\.[^\s@]+$/);
  });

  it("treats a oneOf as neither branch", () => {
    const operation = op({
      path: "/mix",
      parameters: [],
      body: {
        required: false,
        contentType: "application/json",
        schema: {
          oneOf: [
            { type: "string", format: "date-time" },
            { type: "object", required: ["name"], properties: { name: { type: "string", format: "uuid" } } },
          ],
        },
      },
    });
    const { cases } = buildCases(operation, { seed: 4, maxCases: 40 });
    const bodyWrong = cases.find((item) => item.target === "body" && item.kind === "wrong type");
    expect(typeof bodyWrong?.value).not.toBe("string");
    expect(Array.isArray(bodyWrong?.value) || bodyWrong?.value === null || typeof bodyWrong?.value !== "object").toBe(
      true,
    );
    expect(cases.some((item) => item.target === "body.name" && item.kind === "missing required")).toBe(true);
    expect(cases.some((item) => item.target === "body" && item.kind === "bad format")).toBe(true);
  });

  it("stops on a leftover ref and on a deep nest", () => {
    const refOp = op({
      path: "/node",
      parameters: [],
      body: { required: true, contentType: "application/json", schema: { $ref: "#/components/schemas/Node" } },
    });
    const refCases = buildCases(refOp, { seed: 0, maxCases: 20 });
    expect(refCases.cases.map((item) => item.kind).sort()).toEqual(["missing required", "wrong type"]);

    let schema: Schema = { type: "string" };
    for (let i = 0; i < 12; i++) schema = { type: "object", properties: { n: schema } };
    const deep = op({
      path: "/deep",
      parameters: [],
      body: { required: false, contentType: "application/json", schema },
    });
    const deepCases = buildCases(deep, { seed: 0, maxCases: 100 }).cases;
    expect(deepCases.some((item) => item.target.split(".").length > 10)).toBe(false);
    expect(deepCases.some((item) => item.kind === "empty string")).toBe(false);
  });

  it("repeats itself for the same seed, including a negative seed", () => {
    const first = buildCases(sample, { seed: -4, maxCases: 80 });
    const second = buildCases(sample, { seed: -4, maxCases: 80 });
    expect(second).toEqual(first);
    const other = buildCases(sample, { seed: 9, maxCases: 80 });
    expect(other.cases).not.toEqual(first.cases);
  });

  it("uses seed 0 when the seed is left off", () => {
    expect(buildCases(sample, { maxCases: 80 })).toEqual(buildCases(sample, { seed: 0, maxCases: 80 }));
  });

  it("caps per operation and keeps the kept cases in their original order", () => {
    const full = buildCases(sample, { seed: 5, maxCases: 80 });
    const few = buildCases(sample, { seed: 5, maxCases: 4 });
    expect(full.total).toBeGreaterThan(4);
    expect(few.total).toBe(full.total);
    expect(few.cases).toHaveLength(4);
    let cursor = -1;
    for (const item of few.cases) {
      const at = full.cases.findIndex(
        (candidate, index) => index > cursor && candidate.target === item.target && candidate.kind === item.kind,
      );
      expect(at).toBeGreaterThan(cursor);
      expect(item).toEqual(full.cases[at]);
      cursor = at;
    }
    expect(buildCases(sample, { seed: 5, maxCases: 4 }).cases).toEqual(few.cases);
    expect(buildCases(sample, { seed: 6, maxCases: 4 }).cases).not.toEqual(few.cases);
  });

  it("returns every case when the cap is high enough", () => {
    const built = buildCases(sample, { seed: 2, maxCases: 1000 });
    expect(built.cases).toHaveLength(built.total);
    expect(buildCases(sample, { seed: 2, maxCases: 0 }).cases).toEqual([]);
  });

  it("prints a short case line", () => {
    const omitted = find(sample, "body.name", "missing required");
    expect(formatCase(omitted)).toBe("body.name: omitted (missing required)");
    const empty = find(sample, "body.name", "empty string");
    expect(formatCase(empty)).toBe('body.name: "" (empty string)');
  });
});

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isRealDateTime(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value)) return false;
  const date = value.slice(0, 10);
  const time = value.slice(11, 19);
  const [hour, minute, second] = time.split(":").map(Number);
  if (hour === undefined || minute === undefined || second === undefined) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  return isRealDate(date);
}

function isIpv4(value: string): boolean {
  const parts = value.split(".");
  if (parts.length !== 4) return false;
  return parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255 && String(Number(part)) === part);
}
