import { expect, test } from "@playwright/test";

const INBOX_URL = process.env.E2E_INBOX_URL ?? "http://localhost:8025";
const PASSWORD = "correct horse battery";

// Through the real web process, queue, worker and mail server. The pages follow in task P6.
test("a new person confirms their email and signs in", async ({ request, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Uses no page, so the screen width does not matter");
  const email = `e2e-${crypto.randomUUID()}@example.com`;
  const headers = { Origin: baseURL ?? "" };
  const signUp = await request.post("/api/auth/sign-up/email", {
    headers,
    data: { name: "Test Person", email, password: PASSWORD },
  });
  expect(signUp.status(), await signUp.text()).toBe(200);

  let messageId = "";
  await expect
    .poll(async () => {
      const search = await request.get(`${INBOX_URL}/api/v1/search`, { params: { query: `to:${email}` } });
      const { messages } = await search.json();
      messageId = messages[0]?.ID ?? "";
      return messageId;
    })
    .not.toBe("");
  const { Text: text } = await (await request.get(`${INBOX_URL}/api/v1/message/${messageId}`)).json();
  const token = /#token=(\S+)/.exec(text)?.[1] ?? "";

  const credentials = { headers, data: { email, password: PASSWORD } };
  expect((await request.post("/api/auth/sign-in/email", credentials)).status()).toBe(403);
  const verify = await request.get("/api/auth/verify-email", { params: { token: decodeURIComponent(token) } });
  expect(verify.status()).toBe(200);
  expect((await request.post("/api/auth/sign-in/email", credentials)).status()).toBe(200);
  const session = await (await request.get("/api/auth/get-session")).json();
  expect(session.user.email).toBe(email);
});
