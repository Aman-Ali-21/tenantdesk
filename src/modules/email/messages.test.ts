import { describe, expect, it } from "vitest";
import { emailJobSchema, renderEmail } from "./messages";

const url = "https://app.example.com/reset?token=abc";

describe("renderEmail", () => {
  it.each([
    { template: "verify-email", to: "a@example.com", url },
    { template: "reset-password", to: "a@example.com", url },
    { template: "account-exists", to: "a@example.com", url },
    { template: "invite", to: "a@example.com", url, organisation: "Acme" },
  ] as const)("puts the link in the $template email", (job) => {
    const email = renderEmail(job);
    expect(email.to).toBe("a@example.com");
    expect(email.subject).not.toContain("token");
    expect(email.text).toContain(`\n${url}\n`);
  });

  it("keeps an organisation name on one short line", () => {
    const { subject, text } = renderEmail({
      template: "invite",
      to: "a@example.com",
      url,
      organisation: `Acme\r\nBcc: victim@example.com ${"x".repeat(300)}`,
    });
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject.length).toBeLessThan(150);
    expect(text).not.toMatch(/^Bcc:/m);
  });
});

describe("emailJobSchema", () => {
  const valid = { template: "reset-password", to: "a@example.com", url };

  it.each([
    ["several recipients", { ...valid, to: "a@example.com, b@example.com" }],
    ["a header in the address", { ...valid, to: "a@example.com\r\nBcc: b@example.com" }],
    ["a link that is not a web address", { ...valid, url: "javascript:alert(1)" }],
    ["an unknown template", { ...valid, template: "newsletter" }],
  ])("rejects %s", (_name, job) => {
    expect(emailJobSchema.safeParse(valid).success).toBe(true);
    expect(emailJobSchema.safeParse(job).success).toBe(false);
  });
});
