import "dotenv/config";
import express from "express";
import multer from "multer";
import cors from "cors";
import { sendEmail, sendBulkEmails, verifyConnection } from "./emailService.js";

const app = express();
const upload = multer({ storage: multer.memoryStorage() });

// ─── CORS ─────────────────────────────────────────────────────────────────────
app.use(cors({
  origin: process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(",")
    : "*",
  methods: ["GET", "POST"],
}));
app.use(express.json());

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get("/health", (req, res) => {
  res.json({ status: "ok", service: "Email API" });
});

// ─── Send Email ───────────────────────────────────────────────────────────────
app.post("/api/email/send", upload.array("attachments"), async (req, res) => {
  try {
    const { to, cc, bcc, subject, text, html, replyTo } = req.body;

    if (!to || !subject || (!text && !html)) {
      return res.status(400).json({
        success: false,
        message: "Missing required fields: to, subject, and text or html",
      });
    }

    const attachments = (req.files || []).map((file) => ({
      filename: file.originalname,
      content: file.buffer,
      contentType: file.mimetype,
    }));

    const result = await sendEmail({   // ✅ fixed: was emailService.sendEmail
      to: parseRecipients(to),
      cc: cc ? parseRecipients(cc) : undefined,
      bcc: bcc ? parseRecipients(bcc) : undefined,
      subject,
      text,
      html,
      replyTo,
      attachments,
    });

    res.json({
      success: true,
      message: "Email sent successfully",
      messageId: result.messageId,
    });
  } catch (error) {
    console.error("Send email error:", error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ─── Send Bulk Emails ─────────────────────────────────────────────────────────
app.post("/api/email/bulk", async (req, res) => {
  try {
    const { emails } = req.body;

    if (!Array.isArray(emails) || emails.length === 0) {
      return res.status(400).json({ success: false, message: "emails array is required" });
    }

    const results = await sendBulkEmails(emails);  // ✅ fixed: was emailService.sendBulkEmails

    res.json({
      success: true,
      message: `Processed ${results.length} emails`,
      results,
    });
  } catch (error) {
    console.error("Bulk email error:", error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ─── Verify SMTP Connection ───────────────────────────────────────────────────
app.get("/api/email/verify", async (req, res) => {
  try {
    await verifyConnection();  // ✅ fixed: was emailService.verifyConnection
    res.json({ success: true, message: "SMTP connection verified" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ─── 404 Handler ─────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ success: false, message: "Route not found" });
});

// ─── Helper ───────────────────────────────────────────────────────────────────
function parseRecipients(value) {
  if (Array.isArray(value)) return value;
  return value.split(",").map((r) => r.trim()).filter(Boolean);
}

// ─── Start Server ─────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Email API running on http://localhost:${PORT}`);
});

export default app;  // ✅ fixed: was module.exports = app