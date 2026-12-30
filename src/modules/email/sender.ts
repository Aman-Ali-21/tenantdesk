import { createTransport } from "nodemailer";

export type Email = { to: string; subject: string; text: string };

export interface EmailSender {
  /** Throws EmailSendError when the email was not accepted. */
  send(email: Email): Promise<void>;
  close(): void;
}

/** Holds codes only. A mail server's own message can repeat the address or the content. */
export class EmailSendError extends Error {
  override readonly name = "EmailSendError";
  readonly code: string;
  /** The server refused this email for good, so sending it again cannot help. */
  readonly permanent: boolean;

  constructor(reason: { code?: string; responseCode?: number }) {
    const { code = "UNKNOWN", responseCode } = reason;
    super(`The email was not sent (${responseCode ? `${code}, SMTP ${responseCode}` : code})`);
    this.code = code;
    // A refused login (EAUTH) is a configuration fault that can be fixed while the job waits.
    this.permanent = responseCode !== undefined && responseCode >= 500 && code !== "EAUTH";
  }
}

export function createSmtpSender(options: {
  url: string;
  from: string;
  requireTls: boolean;
}): EmailSender {
  const transport = createTransport({
    url: options.url,
    requireTLS: options.requireTls,
    // Below the worker's shutdown limit. The defaults are up to ten minutes.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    send: async ({ to, subject, text }) => {
      try {
        // As an object, the address is never parsed as a list of several.
        await transport.sendMail({ from: options.from, to: { name: "", address: to }, subject, text });
      } catch (error) {
        const { code, responseCode } = error as { code?: string; responseCode?: number };
        throw new EmailSendError({ code, responseCode });
      }
    },
    close: () => transport.close(),
  };
}
