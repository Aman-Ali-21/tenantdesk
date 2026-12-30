import { describe, expect, it } from "vitest";
import { AppError, toErrorResponse } from "./errors";
import { createLogger } from "./logger";

function respond(error: unknown) {
  const lines: string[] = [];
  const logger = createLogger({ level: "debug", destination: { write: (line) => lines.push(line) } });
  const response = toErrorResponse(error, { requestId: "req-1", logger });
  return { response, logged: () => lines.map((line) => JSON.parse(line)) };
}

describe("toErrorResponse", () => {
  it("maps an application error to its status and the standard shape", async () => {
    const { response, logged } = respond(new AppError("NOT_FOUND", "Document not found."));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "NOT_FOUND", message: "Document not found.", requestId: "req-1" },
    });
    expect(logged()).toMatchObject([{ level: "warn", requestId: "req-1" }]);
  });

  it.each([new Error("hunter2 leaked"), "hunter2", null])(
    "hides the details of an unexpected error (%#)",
    async (error) => {
      const { response, logged } = respond(error);
      const body = await response.text();
      expect(response.status).toBe(500);
      expect(JSON.parse(body)).toEqual({
        error: { code: "INTERNAL_ERROR", message: expect.any(String), requestId: "req-1" },
      });
      expect(body).not.toContain("hunter2");
      expect(logged()).toMatchObject([{ level: "error", requestId: "req-1" }]);
    },
  );

  it("never exposes the cause of an application error", async () => {
    const error = new AppError("SERVICE_UNAVAILABLE", "Try again shortly.", {
      cause: new Error("hunter2"),
    });
    const { response } = respond(error);
    const body = await response.text();
    expect(response.status).toBe(503);
    expect(body).not.toContain("hunter2");
    expect(body).not.toContain("stack");
  });
});
