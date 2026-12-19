# 📧 Email Sending API (Hardened)

A lightweight, authenticated transactional email delivery API built with **Node.js**, **Express 5**, **Nodemailer**, and **Vercel Serverless**.

This service strictly handles **email delivery only**. It does not store users, OTPs, verification tokens, or business state.

---

## ⚙️ Environment Variables

Copy `.env.example` to `.env` for local development (never commit `.env`), or configure these in **Vercel Project → Settings → Environment Variables**:

| Variable | Required | Description |
| :--- | :---: | :--- |
| `EMAIL_API_KEY` | **Yes** | Strong random secret (e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). Missing key fails closed with HTTP `503`. |
| `SMTP_HOST` | Yes | SMTP server hostname (default: `smtp.gmail.com`). |
| `SMTP_PORT` | Yes | `587` (enforces STARTTLS) or `465` (enforces implicit TLS). |
| `SMTP_SECURE` | Yes | `true` for port `465`, `false` for port `587` with STARTTLS. |
| `SMTP_USER` | Yes | SMTP username / sender address. |
| `SMTP_PASS` | Yes | SMTP App Password (never commit). |
| `EMAIL_FROM` | Optional | Display sender (`"NexvraPay <no-reply@example.com>"`). Defaults to `SMTP_USER`. |
| `ALLOWED_ORIGINS` | Optional | Comma-separated browser origins allowed by CORS. Empty blocks cross-origin browser requests while still allowing server-to-server calls with no `Origin` header. |
| `RATE_LIMIT_WINDOW_MS` | Optional | Best-effort per-instance rate limit window (default `60000`). |
| `RATE_LIMIT_MAX_REQUESTS` | Optional | Best-effort per-instance max requests per window (default `60`). |

> **Serverless Rate Limiting Note:** In-memory rate limiting on Vercel runs per warm serverless instance only and does **not** provide distributed rate limiting across instances.

---

## 📡 API Endpoints

All `/api/email/*` routes require:

```http
Authorization: Bearer <EMAIL_API_KEY>
```

### `GET /health` *(Public)*
```json
{ "status": "ok", "service": "Email API" }
```

### `POST /api/email/send` *(Protected)*
Accepts `application/json` (max `512kb`) or `multipart/form-data` (max `5` attachments, `5 MB` each).

Limits:
- Max `10` total recipients (`to` + `cc` + `bcc`)
- Max `200` char `subject`
- Max `256 KB` each for `text` and `html`
- Strict email validation & CR/LF header-injection rejection

**Request:**
```json
{
  "to": "recipient@example.com",
  "subject": "Verify your NexvraPay account",
  "html": "<p>Verification link...</p>",
  "text": "Plain text fallback"
}
```

**Success Response (`200`):**
```json
{
  "success": true,
  "message": "Email sent successfully",
  "messageId": "<abc123@smtp.example.com>"
}
```

### `POST /api/email/bulk` *(Protected)*
Max `25` emails per request. Each item is validated strictly.

### `GET /api/email/verify` *(Protected)*
Verifies SMTP connectivity and TLS handshake.

---

## 🔗 NexvraPay Server-to-Server Integration Example

```javascript
const res = await fetch(`${process.env.EMAIL_API_URL}/api/email/send`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${process.env.EMAIL_API_KEY}`,
  },
  body: JSON.stringify({
    to: "merchant@example.com",
    subject: "Verify your NexvraPay account",
    html: "<p>Click here to verify your account.</p>",
    text: "Verify your account using the link provided.",
  }),
});

const data = await res.json();
if (!res.ok || !data.success) {
  throw new Error(data.message || "Email delivery failed");
}
```

---

## 🧪 Testing

Run automated tests (uses mocked SMTP — never sends real emails):

```bash
npm test
```

---

## 🚀 Security Summary

- Fail-closed Bearer token authentication (`timingSafeEqual` over SHA-256 digests).
- Strict TLS SMTP transport (`rejectUnauthorized: true`, `minVersion: TLSv1.2`, `requireTLS: true` on port `587`).
- No wildcard CORS default; server-to-server requests without `Origin` are permitted.
- Header-injection protection across `to`, `cc`, `bcc`, `replyTo`, `subject`, and attachment filenames.
- Sanitized error responses and redacted logs (never logs API keys, passwords, OTPs, tokens, email bodies, or recipient addresses).
