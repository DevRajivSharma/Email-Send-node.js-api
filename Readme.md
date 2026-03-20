# 📧 Email Sending API

A lightweight REST API for sending emails built with **Node.js**, **Express**, and **Nodemailer**. Supports HTML emails, file attachments, multiple recipients, CC/BCC, and bulk sending.

---

## 🚀 Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Setup environment
cp .env.example .env
# Fill in your Gmail credentials in .env

# 3. Start the server
npm start
```

---

## 📁 Project Structure

```
email-api/
├── server.js          # Express app & routes
├── emailService.js    # Nodemailer logic
├── .env               # Your credentials (never commit this)
├── .env.example       # Environment variable template
└── package.json
```

---

## ⚙️ Environment Variables

Create a `.env` file in the root:

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=you@gmail.com
SMTP_PASS=your_app_password_here
EMAIL_FROM="Your Name <you@gmail.com>"
PORT=3000
```

> **Gmail Users** — You must use an **App Password**, not your regular Gmail password.
> Generate one at [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords) (requires 2-Step Verification).

---

## 📡 API Endpoints

### `GET /health`
Check if the server is running.

**Response:**
```json
{ "status": "ok", "service": "Email API" }
```

---

### `GET /api/email/verify`
Verify your SMTP credentials are working before sending.

**Response:**
```json
{ "success": true, "message": "SMTP connection verified" }
```

---

### `POST /api/email/send`
Send a single email. Accepts `application/json` or `multipart/form-data` (for file attachments).

**Request Body:**

| Field         | Type           | Required | Description                              |
|---------------|----------------|----------|------------------------------------------|
| `to`          | string / array | ✅       | Recipient(s), comma-separated or array   |
| `subject`     | string         | ✅       | Email subject                            |
| `html`        | string         | ⚠️       | HTML body (`text` or `html` required)    |
| `text`        | string         | ⚠️       | Plain text body (`text` or `html` required) |
| `cc`          | string / array | ❌       | CC recipients                            |
| `bcc`         | string / array | ❌       | BCC recipients                           |
| `replyTo`     | string         | ❌       | Reply-To address                         |
| `attachments` | file(s)        | ❌       | File uploads (multipart only)            |

**Response:**
```json
{
  "success": true,
  "message": "Email sent successfully",
  "messageId": "<abc123@gmail.com>"
}
```

---

### `POST /api/email/bulk`
Send multiple emails in a single request.

**Request Body:**
```json
{
  "emails": [
    { "to": "user1@example.com", "subject": "Hello", "html": "<p>Hi!</p>" },
    { "to": "user2@example.com", "subject": "Welcome", "text": "Welcome aboard!" }
  ]
}
```

**Response:**
```json
{
  "success": true,
  "message": "Processed 2 emails",
  "results": [
    { "index": 0, "to": "user1@example.com", "success": true, "messageId": "..." },
    { "index": 1, "to": "user2@example.com", "success": true, "messageId": "..." }
  ]
}
```

---

## 🧪 Usage Examples

### cURL — Simple Email
```bash
curl -X POST http://localhost:3000/api/email/send \
  -H "Content-Type: application/json" \
  -d '{
    "to": "recipient@gmail.com",
    "subject": "Hello!",
    "html": "<h1>Hello from Email API</h1>"
  }'
```

### cURL — With Attachment
```bash
curl -X POST http://localhost:3000/api/email/send \
  -F "to=recipient@gmail.com" \
  -F "subject=Report" \
  -F "html=<p>Please find attached.</p>" \
  -F "attachments=@/path/to/file.pdf"
```

### cURL — Multiple Recipients with CC
```bash
curl -X POST http://localhost:3000/api/email/send \
  -H "Content-Type: application/json" \
  -d '{
    "to": "user1@gmail.com, user2@gmail.com",
    "cc": "manager@gmail.com",
    "subject": "Team Update",
    "html": "<p>Hi team!</p>"
  }'
```

### JavaScript (fetch)
```javascript
const res = await fetch("http://localhost:3000/api/email/send", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    to: "recipient@gmail.com",
    subject: "Order Confirmed",
    html: "<h2>Thank you for your order!</h2>",
  }),
});

const data = await res.json();
console.log(data.messageId);
```

### JavaScript (axios)
```javascript
import axios from "axios";

const { data } = await axios.post("http://localhost:3000/api/email/send", {
  to: "recipient@gmail.com",
  subject: "Welcome!",
  html: "<h1>Welcome aboard!</h1>",
});

console.log(data.messageId);
```

---

## 🔗 Integrating into Another Project

If you want to use this API from another Node.js project (e.g., for sending OTPs or password reset emails), create a `mailer.js` helper:

```javascript
const EMAIL_API_URL = process.env.EMAIL_API_URL || "http://localhost:3000";

const sendViaAPI = async (mailOptions) => {
  const res = await fetch(`${EMAIL_API_URL}/api/email/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(mailOptions),
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message);
  return data;
};

export const sendOTP = async (email, otp) => {
  return sendViaAPI({
    to: email,
    subject: "Your OTP Code",
    html: `<h2>Your OTP is: <strong>${otp}</strong></h2>`,
  });
};
```

Add to your app's `.env`:
```env
EMAIL_API_URL=http://localhost:3000
```

---

## 🛠️ Scripts

| Command         | Description                       |
|-----------------|-----------------------------------|
| `npm start`     | Start the server                  |
| `npm run dev`   | Start with auto-reload (nodemon)  |

---

## 📦 Dependencies

| Package      | Purpose                        |
|--------------|--------------------------------|
| `express`    | HTTP server & routing          |
| `nodemailer` | SMTP email sending             |
| `multer`     | File upload handling           |
| `dotenv`     | Environment variable loading   |

---

## 🔒 Security Notes

- Never commit your `.env` file — add it to `.gitignore`
- Use **App Passwords** for Gmail, never your real password
- Consider adding API key authentication before deploying to production

---

## 📄 License

MIT