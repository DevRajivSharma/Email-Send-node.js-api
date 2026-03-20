import "dotenv/config";
import nodemailer from "nodemailer";

// ─── Create Transporter ───────────────────────────────────────────────────────
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || "smtp.gmail.com",
  port: parseInt(process.env.SMTP_PORT || "587"),
  secure: process.env.SMTP_SECURE === "true",
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

// ─── Send Single Email ────────────────────────────────────────────────────────
export async function sendEmail({ to, cc, bcc, subject, text, html, replyTo, attachments }) {
  const mailOptions = {
    from: process.env.EMAIL_FROM || process.env.SMTP_USER,
    to,
    subject,
    ...(cc && { cc }),
    ...(bcc && { bcc }),
    ...(text && { text }),
    ...(html && { html }),
    ...(replyTo && { replyTo }),
    ...(attachments?.length && { attachments }),
  };

  const info = await transporter.sendMail(mailOptions);
  console.log(`Email sent: ${info.messageId} → ${to}`);
  return info;
}

// ─── Send Bulk Emails ─────────────────────────────────────────────────────────
export async function sendBulkEmails(emails) {
  const results = await Promise.allSettled(
    emails.map((email) => sendEmail(email))
  );

  return results.map((result, i) => ({
    index: i,
    to: emails[i].to,
    success: result.status === "fulfilled",
    messageId: result.value?.messageId,
    error: result.reason?.message,
  }));
}

// ─── Verify SMTP Connection ───────────────────────────────────────────────────
export async function verifyConnection() {
  return transporter.verify();
}