import "dotenv/config";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import multer from "multer";
import cors from "cors";
import { sendEmail, sendBulkEmails, verifyConnection } from "./emailService.js";

const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
const HEADER_INJECTION_REGEX = /[\r\n\0]/;

const MAX_RECIPIENTS = 10;
const MAX_BULK_EMAILS = 25;
const MAX_SUBJECT_LENGTH = 200;
const MAX_CONTENT_LENGTH = 256 * 1024; // 256 KB per field (text/html)
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB per attachment
const MAX_FILES = 5;
const MAX_JSON_BODY_SIZE = "512kb";

/**
 * Constant-time secret comparison using SHA-256 digests so length never leaks.
 */
export function safeTokenEquals(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string") return false;
  if (!provided || !expected) return false;
  const a = crypto.createHash("sha256").update(provided, "utf8").digest();
  const b = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}

function hasHeaderInjection(value) {
  return typeof value === "string" && HEADER_INJECTION_REGEX.test(value);
}

function parseRecipients(value) {
  if (Array.isArray(value)) {
    return value.map((v) => (typeof v === "string" ? v.trim() : v));
  }
  if (typeof value === "string") {
    return value
      .split(",")
      .map((r) => r.trim())
      .filter(Boolean);
  }
  return null;
}

function validateRecipientList(value, fieldName, { required = false } = {}) {
  if (value === undefined || value === null || value === "") {
    if (required) return { error: `${fieldName} is required` };
    return { recipients: [] };
  }
  const raw = Array.isArray(value) ? value : [value];
  for (const item of raw) {
    if (typeof item !== "string" || hasHeaderInjection(item)) {
      return { error: `Invalid header value in ${fieldName}` };
    }
  }
  const recipients = parseRecipients(value);
  if (!recipients || recipients.length === 0) {
    if (required) return { error: `${fieldName} must contain at least one valid email address` };
    return { recipients: [] };
  }
  for (const addr of recipients) {
    if (typeof addr !== "string" || addr.length > 254 || hasHeaderInjection(addr) || !EMAIL_REGEX.test(addr)) {
      return { error: `Invalid email address in ${fieldName}` };
    }
  }
  return { recipients };
}

function validateEmailPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Invalid JSON request body" };
  }

  const { to, cc, bcc, subject, text, html, replyTo } = body;

  const toCheck = validateRecipientList(to, "to", { required: true });
  if (toCheck.error) return { error: toCheck.error };

  const ccCheck = validateRecipientList(cc, "cc");
  if (ccCheck.error) return { error: ccCheck.error };

  const bccCheck = validateRecipientList(bcc, "bcc");
  if (bccCheck.error) return { error: bccCheck.error };

  const totalRecipients =
    toCheck.recipients.length + ccCheck.recipients.length + bccCheck.recipients.length;
  if (totalRecipients > MAX_RECIPIENTS) {
    return { error: `Recipient limit exceeded (max ${MAX_RECIPIENTS} per email)` };
  }

  if (typeof subject !== "string" || !subject.trim()) {
    return { error: "subject is required" };
  }
  if (hasHeaderInjection(subject)) {
    return { error: "Invalid characters in subject" };
  }
  if (subject.length > MAX_SUBJECT_LENGTH) {
    return { error: `subject exceeds maximum length of ${MAX_SUBJECT_LENGTH}` };
  }

  if (!text && !html) {
    return { error: "Either text or html content is required" };
  }
  if (text !== undefined && (typeof text !== "string" || text.length > MAX_CONTENT_LENGTH)) {
    return { error: "Invalid or oversized text content" };
  }
  if (html !== undefined && (typeof html !== "string" || html.length > MAX_CONTENT_LENGTH)) {
    return { error: "Invalid or oversized html content" };
  }

  let cleanReplyTo;
  if (replyTo !== undefined && replyTo !== null && replyTo !== "") {
    const rtCheck = validateRecipientList(replyTo, "replyTo");
    if (rtCheck.error || rtCheck.recipients.length !== 1) {
      return { error: "replyTo must be a single valid email address" };
    }
    cleanReplyTo = rtCheck.recipients[0];
  }

  return {
    data: {
      to: toCheck.recipients,
      cc: ccCheck.recipients.length > 0 ? ccCheck.recipients : undefined,
      bcc: bccCheck.recipients.length > 0 ? bccCheck.recipients : undefined,
      subject: subject.trim(),
      text: text || undefined,
      html: html || undefined,
      replyTo: cleanReplyTo,
    },
  };
}

/**
 * Best-effort in-memory fixed-window rate limiter.
 * NOTE: On Vercel serverless deployments each instance has isolated memory,
 * so this provides per-instance abuse damping only — NOT distributed protection.
 */
function createRateLimiter({ windowMs = 60_000, maxRequests = 60 } = {}) {
  const buckets = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const ip = (req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown")
      .toString()
      .split(",")[0]
      .trim();
    const entry = buckets.get(ip);
    if (!entry || now >= entry.resetAt) {
      if (buckets.size > 5000) buckets.clear();
      buckets.set(ip, { count: 1, resetAt: now + windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > maxRequests) {
      return res.status(429).json({
        success: false,
        message: "Too many requests. Please try again later.",
      });
    }
    return next();
  };
}

export function createApp({
  emailHandlers = { sendEmail, sendBulkEmails, verifyConnection },
  env = process.env,
  rateLimitOptions = {},
} = {}) {
  const app = express();
  app.disable("x-powered-by");

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_FILE_SIZE_BYTES,
      files: MAX_FILES,
      fields: 20,
      fieldSize: MAX_CONTENT_LENGTH,
    },
  });

  // Security headers
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (req.path.startsWith("/api/")) {
      res.setHeader("Cache-Control", "no-store");
    }
    next();
  });

  // Strict CORS — no unrestricted wildcard default.
  // Server-to-server requests without an Origin header are always permitted.
  const allowedOrigins = (env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes(origin)) return callback(null, true);
        return callback(null, false);
      },
      methods: ["GET", "POST"],
      allowedHeaders: ["Content-Type", "Authorization"],
    })
  );

  // ─── Health Check (Public, zero sensitive details) ──────────────────────────
  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "Email API" });
  });

  // ─── Fail-Closed Bearer Auth Middleware ─────────────────────────────────────
  const requireApiKey = (req, res, next) => {
    const expectedKey = (env.EMAIL_API_KEY || "").trim();
    if (!expectedKey) {
      return res.status(503).json({
        success: false,
        message: "Email API authentication is not configured on the server",
      });
    }

    const authHeader = req.headers.authorization;
    if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized: valid Bearer token required",
      });
    }

    const providedKey = authHeader.slice(7).trim();
    if (!safeTokenEquals(providedKey, expectedKey)) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized: invalid API key",
      });
    }

    return next();
  };

  const apiRateLimit = createRateLimiter({
    windowMs: Number.parseInt(env.RATE_LIMIT_WINDOW_MS || "60000", 10) || 60_000,
    maxRequests: Number.parseInt(env.RATE_LIMIT_MAX_REQUESTS || "60", 10) || 60,
    ...rateLimitOptions,
  });

  // Authenticate and rate-limit BEFORE JSON body parsing, file uploads, or SMTP operations
  app.use("/api/email", apiRateLimit, requireApiKey);
  app.use(express.json({ limit: MAX_JSON_BODY_SIZE }));

  // ─── Send Email ─────────────────────────────────────────────────────────────
  app.post("/api/email/send", upload.array("attachments", MAX_FILES), async (req, res) => {
    try {
      const validation = validateEmailPayload(req.body);
      if (validation.error) {
        return res.status(400).json({ success: false, message: validation.error });
      }

      const attachments = [];
      for (const file of req.files || []) {
        if (hasHeaderInjection(file.originalname)) {
          return res.status(400).json({ success: false, message: "Invalid attachment filename" });
        }
        attachments.push({
          filename: file.originalname,
          content: file.buffer,
          contentType: file.mimetype,
        });
      }

      const result = await emailHandlers.sendEmail({
        ...validation.data,
        attachments,
      });

      return res.json({
        success: true,
        message: "Email sent successfully",
        messageId: result?.messageId,
      });
    } catch {
      console.error(JSON.stringify({ event: "send_email_error" }));
      return res.status(500).json({
        success: false,
        message: "Failed to send email",
      });
    }
  });

  // ─── Send Bulk Emails ───────────────────────────────────────────────────────
  app.post("/api/email/bulk", async (req, res) => {
    try {
      const { emails } = req.body || {};

      if (!Array.isArray(emails) || emails.length === 0) {
        return res.status(400).json({ success: false, message: "emails array is required" });
      }
      if (emails.length > MAX_BULK_EMAILS) {
        return res.status(400).json({
          success: false,
          message: `Bulk limit exceeded (max ${MAX_BULK_EMAILS} emails per request)`,
        });
      }

      const validatedEmails = [];
      for (let i = 0; i < emails.length; i += 1) {
        const check = validateEmailPayload(emails[i]);
        if (check.error) {
          return res.status(400).json({
            success: false,
            message: `Invalid email at index ${i}: ${check.error}`,
          });
        }
        validatedEmails.push(check.data);
      }

      const results = await emailHandlers.sendBulkEmails(validatedEmails);

      return res.json({
        success: true,
        message: `Processed ${results.length} emails`,
        results,
      });
    } catch {
      console.error(JSON.stringify({ event: "bulk_email_error" }));
      return res.status(500).json({
        success: false,
        message: "Failed to process bulk email request",
      });
    }
  });

  // ─── Verify SMTP Connection ─────────────────────────────────────────────────
  app.get("/api/email/verify", async (_req, res) => {
    try {
      await emailHandlers.verifyConnection();
      return res.json({ success: true, message: "SMTP connection verified" });
    } catch {
      console.error(JSON.stringify({ event: "smtp_verify_error" }));
      return res.status(500).json({
        success: false,
        message: "SMTP verification failed",
      });
    }
  });

  // ─── 404 Handler ────────────────────────────────────────────────────────────
  app.use((_req, res) => {
    res.status(404).json({ success: false, message: "Route not found" });
  });

  // ─── Sanitized Error Handler ────────────────────────────────────────────────
  app.use((err, _req, res, _next) => {
    if (err?.type === "entity.too.large" || err?.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({
        success: false,
        message: "Request or attachment exceeds allowed size limit",
      });
    }
    if (err?.name === "MulterError") {
      return res.status(400).json({
        success: false,
        message: "Invalid file upload request",
      });
    }
    if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
      return res.status(400).json({
        success: false,
        message: "Malformed JSON request body",
      });
    }
    console.error(JSON.stringify({ event: "unhandled_error" }));
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  });

  return app;
}

const app = createApp();

// Only start HTTP listener when executed directly (never on Vercel serverless or test imports)
const isDirectRun =
  !process.env.VERCEL &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(JSON.stringify({ event: "server_started", port: Number(PORT) }));
  });
}

export default app;
