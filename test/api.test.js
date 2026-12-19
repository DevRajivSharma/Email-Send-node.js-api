import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createApp, safeTokenEquals } from "../server.js";
import { buildTransportConfig, sanitizeFilename } from "../emailService.js";

const TEST_API_KEY = "test_email_api_key_64chars_0123456789abcdef0123456789abcdef";

function startTestServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function stopTestServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

describe("Email-Send-node.js-api security & contract suite", () => {
  let server;
  let baseUrl;
  let sentEmails;
  let mockShouldFail;
  let originalConsoleLog;
  let originalConsoleError;
  let capturedLogs;

  beforeEach(async () => {
    sentEmails = [];
    mockShouldFail = false;
    capturedLogs = [];
    originalConsoleLog = console.log;
    originalConsoleError = console.error;
    console.log = (...args) => capturedLogs.push(args.join(" "));
    console.error = (...args) => capturedLogs.push(args.join(" "));

    const app = createApp({
      env: { EMAIL_API_KEY: TEST_API_KEY, ALLOWED_ORIGINS: "https://trusted.example.com" },
      emailHandlers: {
        sendEmail: async (payload) => {
          if (mockShouldFail) {
            throw new Error("SMTP AUTH FAIL super-secret-password-123");
          }
          sentEmails.push(payload);
          return { messageId: "<mock-msg-id@test>" };
        },
        sendBulkEmails: async (emails) => {
          if (mockShouldFail) throw new Error("SMTP BULK FAIL secret");
          return emails.map((e, i) => {
            sentEmails.push(e);
            return { index: i, success: true, messageId: `<bulk-${i}@test>` };
          });
        },
        verifyConnection: async () => {
          if (mockShouldFail) throw new Error("SMTP VERIFY FAIL secret-pass");
          return true;
        },
      },
    });
    ({ server, baseUrl } = await startTestServer(app));
  });

  afterEach(async () => {
    console.log = originalConsoleLog;
    console.error = originalConsoleError;
    await stopTestServer(server);
  });

  it("1. GET /health is public and exposes no sensitive info", async () => {
    const res = await fetch(`${baseUrl}/health`);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(body, { status: "ok", service: "Email API" });
  });

  it("2. rejects missing API key on /send with 401", async () => {
    const res = await fetch(`${baseUrl}/api/email/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to: "a@example.com", subject: "Hi", text: "Hello" }),
    });
    assert.equal(res.status, 401);
    assert.equal(sentEmails.length, 0);
  });

  it("3. rejects incorrect API key with 401", async () => {
    const res = await fetch(`${baseUrl}/api/email/send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer wrong-key",
      },
      body: JSON.stringify({ to: "a@example.com", subject: "Hi", text: "Hello" }),
    });
    assert.equal(res.status, 401);
    assert.equal(sentEmails.length, 0);
  });

  it("4. accepts valid API key (server-to-server without Origin) and preserves contract", async () => {
    const res = await fetch(`${baseUrl}/api/email/send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_API_KEY}`,
      },
      body: JSON.stringify({
        to: "recipient@example.com",
        subject: "Verify your NexvraPay account",
        html: "<p>Verify</p>",
        text: "Verify plain text",
      }),
    });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(body, {
      success: true,
      message: "Email sent successfully",
      messageId: "<mock-msg-id@test>",
    });
    assert.equal(sentEmails.length, 1);
  });

  it("5. fails closed with 503 when EMAIL_API_KEY is missing on server", async () => {
    const unconfiguredApp = createApp({ env: {} });
    const started = await startTestServer(unconfiguredApp);
    try {
      const res = await fetch(`${started.baseUrl}/api/email/send`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_API_KEY}`,
        },
        body: JSON.stringify({ to: "a@example.com", subject: "Hi", text: "Hello" }),
      });
      assert.equal(res.status, 503);
    } finally {
      await stopTestServer(started.server);
    }
  });

  it("6. rejects invalid recipients and enforces recipient limit", async () => {
    const bad = await fetch(`${baseUrl}/api/email/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TEST_API_KEY}` },
      body: JSON.stringify({ to: "not-an-email", subject: "Hi", text: "Hello" }),
    });
    assert.equal(bad.status, 400);

    const tooMany = Array.from({ length: 11 }, (_, i) => `user${i}@example.com`);
    const limitRes = await fetch(`${baseUrl}/api/email/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TEST_API_KEY}` },
      body: JSON.stringify({ to: tooMany, subject: "Hi", text: "Hello" }),
    });
    assert.equal(limitRes.status, 400);
  });

  it("7. rejects oversized JSON payloads with 413", async () => {
    const huge = "a".repeat(600 * 1024);
    const res = await fetch(`${baseUrl}/api/email/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TEST_API_KEY}` },
      body: JSON.stringify({ to: "a@example.com", subject: "Hi", html: huge }),
    });
    assert.equal(res.status, 413);
  });

  it("8. rejects header injection in subject and recipient", async () => {
    const res1 = await fetch(`${baseUrl}/api/email/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TEST_API_KEY}` },
      body: JSON.stringify({ to: "a@example.com", subject: "Hi\r\nBcc: evil@attacker.com", text: "Hello" }),
    });
    assert.equal(res1.status, 400);

    const res2 = await fetch(`${baseUrl}/api/email/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TEST_API_KEY}` },
      body: JSON.stringify({ to: "a@example.com\r\nBcc: evil@attacker.com", subject: "Hi", text: "Hello" }),
    });
    assert.equal(res2.status, 400);
    assert.equal(sanitizeFilename("../bad\r\nfile.pdf"), ".._badfile.pdf");
  });

  it("9. protects /api/email/bulk and /api/email/verify against unauthorized access", async () => {
    const bulk = await fetch(`${baseUrl}/api/email/bulk`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emails: [{ to: "a@example.com", subject: "Hi", text: "Hello" }] }),
    });
    assert.equal(bulk.status, 401);

    const verify = await fetch(`${baseUrl}/api/email/verify`);
    assert.equal(verify.status, 401);

    const verifyOk = await fetch(`${baseUrl}/api/email/verify`, {
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    });
    assert.equal(verifyOk.status, 200);
  });

  it("10. blocks untrusted browser Origin while allowing trusted Origin", async () => {
    const badCors = await fetch(`${baseUrl}/health`, {
      headers: { Origin: "https://evil.example.com" },
    });
    assert.equal(badCors.headers.get("access-control-allow-origin"), null);

    const okCors = await fetch(`${baseUrl}/health`, {
      headers: { Origin: "https://trusted.example.com" },
    });
    assert.equal(okCors.headers.get("access-control-allow-origin"), "https://trusted.example.com");
  });

  it("11. sanitizes SMTP failure responses and redacts secrets from logs", async () => {
    mockShouldFail = true;
    const res = await fetch(`${baseUrl}/api/email/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TEST_API_KEY}` },
      body: JSON.stringify({
        to: "secret-user@example.com",
        subject: "OTP",
        text: "OTP=987654",
      }),
    });
    const body = await res.json();
    assert.equal(res.status, 500);
    assert.equal(body.message, "Failed to send email");
    assert.ok(!JSON.stringify(body).includes("super-secret-password-123"));
    const allLogs = capturedLogs.join("\n");
    assert.ok(!allLogs.includes(TEST_API_KEY));
    assert.ok(!allLogs.includes("super-secret-password-123"));
    assert.ok(!allLogs.includes("987654"));
    assert.ok(!allLogs.includes("secret-user@example.com"));
  });

  it("12. enforces strict TLS on port 587 (STARTTLS) and port 465 (implicit TLS)", () => {
    const cfg587 = buildTransportConfig({ SMTP_HOST: "smtp.gmail.com", SMTP_PORT: "587", SMTP_SECURE: "false" });
    assert.equal(cfg587.secure, false);
    assert.equal(cfg587.requireTLS, true);
    assert.equal(cfg587.tls.rejectUnauthorized, true);

    const cfg465 = buildTransportConfig({ SMTP_HOST: "smtp.gmail.com", SMTP_PORT: "465", SMTP_SECURE: "true" });
    assert.equal(cfg465.secure, true);
    assert.equal(cfg465.tls.rejectUnauthorized, true);

    assert.equal(safeTokenEquals(TEST_API_KEY, TEST_API_KEY), true);
    assert.equal(safeTokenEquals("short", TEST_API_KEY), false);
    assert.equal(safeTokenEquals("", TEST_API_KEY), false);
  });
});
