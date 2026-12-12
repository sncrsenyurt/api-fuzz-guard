import { describe, expect, it } from "vitest";
import type { Operation } from "../src/operations.js";
import { operationMatches, selectOperations } from "../src/selectOperations.js";

const notes: Operation[] = [
  { method: "get", path: "/notes/{noteId}", operationId: "getNote", parameters: [] },
  { method: "post", path: "/notes/{noteId}", operationId: "addNote", parameters: [] },
  { method: "get", path: "/health", parameters: [] },
];

describe("selectOperations", () => {
  it("matches an operationId or METHOD /path", () => {
    expect(operationMatches(notes[0]!, "getNote")).toBe(true);
    expect(operationMatches(notes[0]!, "GET /notes/{noteId}")).toBe(true);
    expect(operationMatches(notes[0]!, "get /notes/{noteId}")).toBe(true);
    expect(operationMatches(notes[0]!, "POST /notes/{noteId}")).toBe(false);
    expect(operationMatches(notes[2]!, "GET /health")).toBe(true);
    expect(operationMatches(notes[2]!, "getNote")).toBe(false);
  });

  it("keeps every operation when no filter is set", () => {
    expect(selectOperations(notes, [], [])).toEqual(notes);
  });

  it("keeps the named operations and then applies skip", () => {
    expect(selectOperations(notes, ["getNote", "nope"], []).map((op) => op.operationId ?? op.path)).toEqual([
      "getNote",
    ]);
    expect(selectOperations(notes, ["get /notes/{noteId}", "addNote"], ["addNote"]).map((op) => op.operationId)).toEqual([
      "getNote",
    ]);
    expect(selectOperations(notes, [], ["GET /health", "addNote"]).map((op) => op.operationId ?? op.path)).toEqual([
      "getNote",
    ]);
  });

  it("returns an empty list when skip removes the only match", () => {
    expect(selectOperations(notes, ["getNote"], ["getNote"])).toEqual([]);
  });

  it("errors when --only matches nothing", () => {
    expect(() => selectOperations(notes, ["missing"], [])).toThrow("no operation matched --only");
  });
});
