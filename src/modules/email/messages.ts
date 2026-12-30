import { z } from "zod";
import type { Email } from "./sender";

const base = {
  to: z.email(),
  url: z.url({ protocol: /^https?$/ }),
};

/** What the queue stores. The link contains a secret, so a job must not outlive its use. */
export const emailJobSchema = z.discriminatedUnion("template", [
  z.object({ ...base, template: z.literal("verify-email") }),
  z.object({ ...base, template: z.literal("reset-password") }),
  z.object({ ...base, template: z.literal("account-exists") }),
  z.object({ ...base, template: z.literal("invite"), organisation: z.string().min(1) }),
]);
export type EmailJob = z.infer<typeof emailJobSchema>;

const MAX_NAME_LENGTH = 80;

/** A person chose this name, so it must not add lines or crowd out the rest of the email. */
function singleLine(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
}

export function renderEmail(job: EmailJob): Email {
  switch (job.template) {
    case "verify-email":
      return write(job, "Confirm your email address", "Open this link to confirm your email address:", [
        "If you did not create a TenantDesk account, ignore this email.",
      ]);
    case "reset-password":
      return write(job, "Reset your password", "Open this link to choose a new password:", [
        "If you did not ask for this, ignore this email. Your password has not changed.",
      ]);
    case "account-exists":
      return write(
        job,
        "You already have a TenantDesk account",
        "Someone tried to create an account with your email address, but you already have one. If you forgot your password, open this link:",
        ["If this was not you, ignore this email. Nothing has changed."],
      );
    case "invite": {
      const name = singleLine(job.organisation);
      return write(
        job,
        `You are invited to join ${name} on TenantDesk`,
        `Open this link to join ${name} on TenantDesk:`,
        ["If you do not know who invited you, ignore this email."],
      );
    }
  }
}

function write(job: EmailJob, subject: string, intro: string, closing: string[]): Email {
  return { to: job.to, subject, text: `${[intro, job.url, ...closing].join("\n\n")}\n` };
}
