import { describe, expect, it } from "vitest";
import { exercisedConstraints } from "../src/coverage.js";
import type { Operation } from "../src/operations.js";

const note: Operation = {
  method: "post",
  path: "/notes/{id}",
  operationId: "addNote",
  parameters: [
    {
      name: "id",
      in: "path",
      required: true,
      schema: { type: "string", minLength: 1, maxLength: 8, format: "uuid" },
    },
  ],
  body: {
    required: true,
    contentType: "application/json",
    schema: {
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string", minLength: 1 },
        score: { type: "integer", minimum: 0, maximum: 5 },
        sort: { type: "string", enum: ["a", "b"] },
      },
    },
  },
};

describe("exercisedConstraints", () => {
  it("records each constraint a sent case actually hits", () => {
    expect(
      exercisedConstraints(note, [
        { target: "path id", kind: "empty string" },
        { target: "path id", kind: "very long text" },
        { target: "path id", kind: "bad format" },
        { target: "path id", kind: "missing required" },
        { target: "path id", kind: "wrong type" },
        { target: "body.score", kind: "negative number" },
        { target: "body.score", kind: "overflow number" },
        { target: "body.sort", kind: "invalid enum" },
        { target: "body.title", kind: "empty string" },
      ]),
    ).toEqual(["minLength", "maxLength", "minimum", "maximum", "enum", "required", "format", "type"]);
  });

  it("skips a constraint when that case was not sent", () => {
    expect(exercisedConstraints(note, [{ target: "body.score", kind: "negative number" }])).toEqual(["minimum"]);
    expect(exercisedConstraints(note, [{ target: "body.title", kind: "very long text" }])).toEqual([]);
  });

  it("counts required even when the schema is only on the parameter", () => {
    const op: Operation = {
      method: "get",
      path: "/items/{id}",
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
    };
    expect(exercisedConstraints(op, [{ target: "path id", kind: "missing required" }])).toEqual(["required"]);
    expect(exercisedConstraints(op, [{ target: "path id", kind: "empty string" }])).toEqual([]);
  });
});
