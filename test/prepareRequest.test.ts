import { describe, expect, it } from "vitest";
import { baselineValue, prepareRequest } from "../src/prepareRequest.js";
import type { Operation } from "../src/operations.js";

const note: Operation = {
  method: "post",
  path: "/notes/{noteId}",
  operationId: "addNote",
  parameters: [
    {
      name: "noteId",
      in: "path",
      required: true,
      example: "hello",
      schema: { type: "string", default: "fallback" },
    },
    {
      name: "verbose",
      in: "query",
      schema: { type: "boolean", default: true },
    },
    {
      name: "X-Trace",
      in: "header",
      schema: { type: "string", format: "uuid" },
    },
  ],
  body: {
    required: true,
    contentType: "application/json",
    example: { title: "hello", score: 3 },
    schema: {
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string", example: "hello" },
        score: { type: "integer", minimum: 0, maximum: 5, default: 3 },
      },
    },
  },
};

describe("baselineValue", () => {
  it("prefers an example, then a default, then an enum", () => {
    expect(baselineValue({ type: "string", example: "from-example", default: "from-default", enum: ["a"] })).toBe(
      "from-example",
    );
    expect(baselineValue({ type: "string", default: "from-default", enum: ["a", "b"] })).toBe("from-default");
    expect(baselineValue({ type: "string", enum: ["a", "b"] })).toBe("a");
    expect(baselineValue({ type: "boolean", default: false })).toBe(false);
    expect(baselineValue({ type: "integer" })).toBe(1);
    expect(baselineValue({ type: "integer", minimum: 0 })).toBe(0);
    expect(baselineValue({ type: "integer", minimum: 0, exclusiveMinimum: true })).toBe(1);
    expect(baselineValue({ type: "string", format: "email" })).toBe("user@example.com");
    expect(baselineValue({ type: "string", minLength: 10 })).toBe("sampleaaaa");
  });

  it("uses the first examples entry and merges allOf", () => {
    expect(baselineValue({ type: "string", examples: ["one", "two"], default: "no" })).toBe("one");
    expect(
      baselineValue({
        allOf: [
          { type: "object", properties: { text: { type: "string", example: "hi" } } },
          { type: "object", properties: { score: { type: "integer", default: 4 } } },
        ],
      }),
    ).toEqual({ text: "hi", score: 4 });
    expect(
      baselineValue({
        oneOf: [{ type: "string", example: "from-one" }, { type: "integer" }],
      }),
    ).toBe("from-one");
  });
});

describe("prepareRequest", () => {
  it("keeps baseline values on fields the case does not touch", () => {
    const prepared = prepareRequest(
      note,
      { target: "body.score", kind: "negative number", value: -1 },
      [{ name: "X-Test", value: "ping" }],
    );
    expect(prepared.method).toBe("POST");
    expect(prepared.path).toBe("/notes/hello");
    expect(prepared.query).toEqual({ verbose: "true" });
    expect(prepared.headers["X-Test"]).toBe("ping");
    expect(prepared.headers["X-Trace"]).toBe("00000000-0000-4000-8000-000000000000");
    expect(prepared.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(prepared.body ?? "")).toEqual({ title: "hello", score: -1 });
  });

  it("drops an omitted field and merges an extra property", () => {
    const omitted = prepareRequest(note, { target: "body.title", kind: "missing required", omit: true }, []);
    expect(JSON.parse(omitted.body ?? "")).toEqual({ score: 3 });

    const extra = prepareRequest(
      note,
      { target: "body", kind: "extra property", value: { other: 1 } },
      [],
    );
    expect(JSON.parse(extra.body ?? "")).toEqual({ title: "hello", score: 3, other: 1 });

    const noBody = prepareRequest(note, { target: "body", kind: "missing required", omit: true }, []);
    expect(noBody.body).toBeUndefined();
    expect(noBody.headers["content-type"]).toBeUndefined();
  });

  it("applies path, query, and header cases", () => {
    const emptyPath = prepareRequest(note, { target: "path noteId", kind: "empty string", value: "" }, []);
    expect(emptyPath.path).toBe("/notes/");

    const quiet = prepareRequest(note, { target: "query verbose", kind: "missing required", omit: true }, []);
    expect(quiet.query).toEqual({});

    const traced = prepareRequest(note, { target: "header X-Trace", kind: "wrong type", value: 7 }, []);
    expect(traced.headers["X-Trace"]).toBe("7");
  });

  it("lets a parameter example beat the schema default", () => {
    const prepared = prepareRequest(
      {
        method: "get",
        path: "/items/{id}",
        parameters: [
          { name: "id", in: "path", required: true, example: "from-param", schema: { type: "string", default: "from-schema" } },
        ],
      },
      { target: "query unused", kind: "wrong type", value: 1 },
      [],
    );
    expect(prepared.path).toBe("/items/from-param");
  });
});
