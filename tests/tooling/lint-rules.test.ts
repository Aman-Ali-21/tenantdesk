import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint();

async function ruleIdsFor(code: string, filePath = "src/example.ts") {
  const results = await eslint.lintText(code, { filePath });
  return results.flatMap((result) => result.messages.map((message) => message.ruleId));
}

// Loading the full Next.js lint config is slow on a cold start.
describe("lint rules", { timeout: 60_000 }, () => {
  it("rejects explicit any", async () => {
    expect(await ruleIdsFor("export const value: any = 1;\n")).toContain(
      "@typescript-eslint/no-explicit-any",
    );
  });

  it("rejects comments that silence type errors", async () => {
    expect(await ruleIdsFor("// @ts-ignore\nexport const value: string = 1;\n")).toContain(
      "@typescript-eslint/ban-ts-comment",
    );
  });

  it("keeps sign-in tables inside the auth module", async () => {
    const code = 'import { sessions } from "@/db/schema";\nexport const table = sessions;\n';
    expect(await ruleIdsFor(code)).toContain("no-restricted-imports");
    expect(await ruleIdsFor(code, "src/modules/orgs/repository.ts")).toContain("no-restricted-imports");
    expect(await ruleIdsFor(code, "src/modules/auth/auth.ts")).toEqual([]);
  });

  it("accepts typed code", async () => {
    expect(await ruleIdsFor("export const value: unknown = 1;\n")).toEqual([]);
  });
});
