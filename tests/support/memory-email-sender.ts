import type { Email, EmailSender } from "@/modules/email/sender";

/** Keeps emails in memory, so tests can read what would have been sent. */
export function createMemoryEmailSender(): EmailSender & { sent: Email[] } {
  const sent: Email[] = [];
  return {
    sent,
    send: async (email) => {
      sent.push(email);
    },
    close: () => {},
  };
}
