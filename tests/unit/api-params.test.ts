import { describe, expect, it } from "vitest";

import { intParam, oneOf, readJson, stringField } from "@/lib/api/params";

function jsonRequest(body: string) {
  return new Request("http://localhost/api/x", { method: "POST", body });
}

describe("readJson", () => {
  it("parses a JSON body", async () => {
    expect(await readJson(jsonRequest('{"a":1}'))).toEqual({ a: 1 });
  });
  it("treats an empty body as an empty object", async () => {
    expect(await readJson(jsonRequest("   "))).toEqual({});
  });
  it("rejects malformed JSON with a validation error", async () => {
    await expect(readJson(jsonRequest("{bad"))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("intParam", () => {
  it("reads an integer query parameter", () => {
    expect(intParam("http://localhost/api/me/schedule?year=2026&month=12", "month")).toBe(12);
  });
  it("rejects a missing or non-integer value", () => {
    expect(() => intParam("http://localhost/api/me/schedule?year=abc", "year")).toThrow();
    expect(() => intParam("http://localhost/api/me/schedule", "year")).toThrow();
    expect(() => intParam("http://localhost/api/me/schedule?month=1.5", "month")).toThrow();
  });
});

describe("oneOf", () => {
  it("accepts an allowed value and rejects anything else", () => {
    expect(oneOf("APPROVED", ["APPROVED", "REJECTED"] as const, "decision")).toBe("APPROVED");
    expect(() => oneOf("MAYBE", ["APPROVED", "REJECTED"] as const, "decision")).toThrow(/"decision"/);
    expect(() => oneOf(undefined, ["APPROVED"] as const, "decision")).toThrow();
  });
});

describe("stringField", () => {
  it("returns a non-empty string field", () => {
    expect(stringField({ employeeId: "e1" }, "employeeId")).toBe("e1");
  });
  it("rejects missing, empty or non-string fields", () => {
    expect(() => stringField({}, "employeeId")).toThrow();
    expect(() => stringField({ employeeId: "" }, "employeeId")).toThrow();
    expect(() => stringField({ employeeId: 5 }, "employeeId")).toThrow();
    expect(() => stringField(null, "employeeId")).toThrow();
  });
});
