import "dotenv/config";
import nodemailer from "nodemailer";

let customTransporter = null;

/**
 * Allows automated tests to inject a mocked Nodemailer transporter.
 */
export function setTransporter(transporter) {
  customTransporter = transporter;
}

export function resetTransporter() {
  customTransporter = null;
}

/**
 * Builds strict TLS SMTP configuration from server environment variables.
 * - Port 465 or SMTP_SECURE=true uses implicit TLS.
 * - Port 587 enforces STARTTLS (requireTLS: true).
 * - Certificate verification (rejectUnauthorized: true) is always enforced.
 */
export function buildTransportConfig(env = process.env) {
  const host = (env.SMTP_HOST || "smtp.gmail.com").trim();
  const port = Number.parseInt(env.SMTP_PORT || "587", 10);
  const resolvedPort = Number.isFinite(port) && port > 0 && port <= 65535 ? port : 587;
  const secure = env.SMTP_SECURE === "true" || resolvedPort === 465;
  const requireTLS = !secure && resolvedPort === 587;

  return {
    host,
    port: resolvedPort,
    secure,
    requireTLS,
    auth: {
      user: env.SMTP_USER,
      pass: env.SMTP_PASS,
    },
    tls: {
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}

function getTransporter() {
  if (customTransporter) return customTransporter;
  return nodemailer.createTransport(buildTransportConfig());
}

/**
 * Strips CR/LF, NUL, and path separators from attachment filenames.
 */
export function sanitizeFilename(name) {
  if (typeof name !== "string") return "attachment";
  const cleaned = name
    .replace(/[\r\n\0]/g, "")
    .replace(/[\\/]/g, "_")
    .trim();
  return cleaned ? cleaned.slice(0, 120) : "attachment";
}

function countRecipients(value) {
  if (!value) return 0;
  return Array.isArray(value) ? value.length : 1;
}

// ─── Send Single Email ────────────────────────────────────────────────────────
export async function sendEmail({ to, cc, bcc, subject, text, html, replyTo, attachments }) {
  const fromAddress = (process.env.EMAIL_FROM || process.env.SMTP_USER || "").trim();
  if (!fromAddress) {
    throw new Error("SMTP sender address is not configured");
  }

  const safeAttachments = Array.isArray(attachments)
    ? attachments.map((att) => ({
        filename: sanitizeFilename(att.filename),
        content: att.content,
        contentType: att.contentType,
      }))
    : undefined;

  const mailOptions = {
    from: fromAddress,
    to,
    subject,
    ...(cc && cc.length > 0 && { cc }),
    ...(bcc && bcc.length > 0 && { bcc }),
    ...(text && { text }),
    ...(html && { html }),
    ...(replyTo && { replyTo }),
    ...(safeAttachments?.length && { attachments: safeAttachments }),
  };

  const transporter = getTransporter();
  const info = await transporter.sendMail(mailOptions);

  // Redacted structured log: never log API keys, passwords, tokens, bodies, or recipient addresses
  const recipientCount = countRecipients(to) + countRecipients(cc) + countRecipients(bcc);
  console.log(
    JSON.stringify({
      event: "email_sent",
      messageId: info?.messageId || null,
      recipientCount,
      attachmentCount: safeAttachments?.length || 0,
    })
  );

  return info;
}

// ─── Send Bulk Emails ─────────────────────────────────────────────────────────
export async function sendBulkEmails(emails) {
  const results = await Promise.allSettled(
    emails.map((email) => sendEmail(email))
  );

  return results.map((result, i) => ({
    index: i,
    success: result.status === "fulfilled",
    ...(result.status === "fulfilled"
      ? { messageId: result.value?.messageId }
      : { error: "Failed to deliver email" }),
  }));
}

// ─── Verify SMTP Connection ───────────────────────────────────────────────────
export async function verifyConnection() {
  const transporter = getTransporter();
  return transporter.verify();
}
