import { describe, expect, it } from "vitest";
import { classifyStatus, isFinding } from "../src/classify.js";

describe("classifyStatus", () => {
  it("treats 5xx as a crash and 2xx as accepted invalid input", () => {
    expect(classifyStatus(500)).toBe("crash");
    expect(classifyStatus(503)).toBe("crash");
    expect(classifyStatus(599)).toBe("crash");
    expect(classifyStatus(200)).toBe("accepted-invalid");
    expect(classifyStatus(201)).toBe("accepted-invalid");
    expect(classifyStatus(204)).toBe("accepted-invalid");
    expect(isFinding("crash")).toBe(true);
    expect(isFinding("accepted-invalid")).toBe(true);
  });

  it("treats 4xx as a rejection, not a finding", () => {
    expect(classifyStatus(400)).toBe("rejected");
    expect(classifyStatus(404)).toBe("rejected");
    expect(classifyStatus(422)).toBe("rejected");
    expect(classifyStatus(408)).toBe("rejected");
    expect(isFinding("rejected")).toBe(false);
  });

  it("keeps network failures and timeouts out of the findings", () => {
    expect(classifyStatus(0)).toBe("transport");
    expect(classifyStatus(-1)).toBe("transport");
    expect(classifyStatus(Number.NaN)).toBe("transport");
    expect(isFinding("transport")).toBe(false);
  });

  it("does not call other status codes findings", () => {
    expect(classifyStatus(100)).toBe("other");
    expect(classifyStatus(301)).toBe("other");
    expect(classifyStatus(304)).toBe("other");
    expect(isFinding("other")).toBe(false);
  });
});
