"use strict";

const env = require("../config/env");

// Delivery, in order of preference:
//   1. Resend's HTTP API when RESEND_API_KEY is set (works on Cloudflare Workers)
//   2. SMTP via nodemailer when SMTP_HOST/SMTP_USER are set (plain Node only)
//   3. Otherwise the email is logged instead of sent (development)

let transporter = null;

function getSmtpTransporter() {
  if (transporter) return transporter;
  if (env.isWorker || !env.SMTP_HOST || !env.SMTP_USER) return null;
  const nodemailer = require("nodemailer");
  transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD },
  });
  return transporter;
}

async function sendViaResend({ from, to, subject, text, html }) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, to: [to], subject, text, html }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Email send failed (${res.status}): ${body.message || res.statusText}`);
  }
  return { messageId: body.id };
}

async function sendEmail({ to, subject, text, html }) {
  const from = `"${env.SMTP_FROM_NAME}" <${env.SMTP_FROM_EMAIL}>`;

  if (env.RESEND_API_KEY) return sendViaResend({ from, to, subject, text, html });

  const smtp = getSmtpTransporter();
  if (smtp) return smtp.sendMail({ from, to, subject, text, html });

  console.log("\n===== [DEV MAIL — not sent] =====");
  console.log("To:      ", to);
  console.log("Subject: ", subject);
  console.log("Text:    ", text);
  console.log("=================================\n");
  return { messageId: "dev-" + Date.now() };
}

async function sendPasswordResetEmail({ to, fullName, resetUrl }) {
  const subject = "Diamond Body — Reset your password";
  const text =
`Hi ${fullName || "there"},

We received a request to reset your Diamond Body password.

Click the link below to set a new password. This link expires in 1 hour.

${resetUrl}

If you didn't request this, you can safely ignore this email.

— Diamond Body Team`;
  const html = `
<!doctype html><html><body style="font-family: Arial, sans-serif; background:#F5F5F5; padding:24px;">
  <div style="max-width:520px; margin:0 auto; background:white; border-radius:16px; padding:32px; border:1px solid #eee;">
    <h1 style="color:#4A0E16; font-family:Georgia,serif; margin:0 0 12px;">Reset your password</h1>
    <p>Hi ${fullName || "there"},</p>
    <p>We received a request to reset your Diamond Body password. Click the button below to choose a new one.</p>
    <p style="text-align:center; margin:32px 0;">
      <a href="${resetUrl}"
         style="display:inline-block; background:#4A0E16; color:white; padding:14px 28px; border-radius:999px; text-decoration:none; font-weight:600;">
         Reset Password
      </a>
    </p>
    <p style="color:#666; font-size:12px;">This link expires in 1 hour. If you didn't request this, ignore this email.</p>
    <hr style="border:none; border-top:1px solid #eee; margin:24px 0;"/>
    <p style="color:#999; font-size:11px; text-align:center;">Diamond Body Wellness Ltd</p>
  </div>
</body></html>`;
  return sendEmail({ to, subject, text, html });
}

module.exports = { sendEmail, sendPasswordResetEmail };
