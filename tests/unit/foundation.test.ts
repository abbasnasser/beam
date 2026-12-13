import { describe, expect, it } from "vitest";
import { z } from "zod";

import { parseServerEnv } from "@/config/env.schema";
import { AppError, toErrorBody } from "@/lib/errors/app-error";
import { parseOrThrow, slugSchema } from "@/lib/validation";

describe("environment validation", () => {
  it("accepts a PostgreSQL URL and applies defaults", () => {
    const env = parseServerEnv({
      DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      BETTER_AUTH_SECRET: "x".repeat(32),
    });
    expect(env.NODE_ENV).toBe("development");
    expect(env.APP_URL).toBe("http://localhost:3000");
  });

  it("rejects a missing or non-PostgreSQL URL without echoing values", () => {
    expect(() => parseServerEnv({})).toThrow(/DATABASE_URL/);
    expect(() => parseServerEnv({ DATABASE_URL: "mysql://secret-host/db" })).toThrow(
      /must be a PostgreSQL connection string/,
    );
    expect(() => parseServerEnv({ DATABASE_URL: "mysql://secret-host/db" })).not.toThrow(/secret-host/);
  });
});

describe("error conventions", () => {
  it("exposes expected errors with their status and details", () => {
    const { status, body } = toErrorBody(new AppError("FORBIDDEN", "Not allowed"));
    expect(status).toBe(403);
    expect(body.error).toEqual({ code: "FORBIDDEN", message: "Not allowed" });
  });

  it("hides unexpected errors behind a generic message", () => {
    const { status, body } = toErrorBody(new Error("relation users does not exist"));
    expect(status).toBe(500);
    expect(body.error.code).toBe("INTERNAL_ERROR");
    expect(body.error.message).not.toContain("relation");
  });
});

describe("validation conventions", () => {
  it("returns parsed data on success", () => {
    expect(parseOrThrow(z.object({ n: z.coerce.number() }), { n: "3" })).toEqual({ n: 3 });
  });

  it("throws VALIDATION_ERROR with field errors", () => {
    try {
      parseOrThrow(z.object({ slug: slugSchema }), { slug: "Bad Slug" });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      const appError = error as AppError;
      expect(appError.code).toBe("VALIDATION_ERROR");
      expect(appError.details).toMatchObject({ fieldErrors: { slug: [expect.any(String)] } });
    }
  });
});
