import "server-only";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — outgoing email (SMTP via nodemailer). SERVER ONLY.
   Configure in the environment (works with Gmail / Google Workspace app
   passwords, Zoho, Outlook 365, Amazon SES SMTP, Brevo, etc.):
     SMTP_HOST, SMTP_PORT (465 = SSL, 587 = STARTTLS), SMTP_USER, SMTP_PASS,
     SMTP_FROM (e.g. "FixIndia <billing@fixindia.in>"; defaults to SMTP_USER)
   ────────────────────────────────────────────────────────────────────────── */
import nodemailer, { type Transporter } from "nodemailer";

let cached: Transporter | null = null;

export function mailerConfigured(): boolean {
  return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function transporter(): Transporter {
  if (cached) return cached;
  const port = Number(process.env.SMTP_PORT || 587);
  cached = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  return cached;
}

export interface OutgoingMail {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  bcc?: string;
  fromName?: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
}

export async function sendMail(mail: OutgoingMail): Promise<void> {
  const fromAddr = process.env.SMTP_FROM || process.env.SMTP_USER!;
  // When a store name is given and SMTP_FROM has no display name, show the store name.
  const from = mail.fromName && !/</.test(fromAddr) ? `"${mail.fromName.replace(/"/g, "")}" <${fromAddr}>` : fromAddr;
  await transporter().sendMail({
    from, to: mail.to, subject: mail.subject, html: mail.html, text: mail.text,
    replyTo: mail.replyTo || undefined, bcc: mail.bcc || undefined, attachments: mail.attachments,
  });
}

/** Sender address the server sends from (no secrets). "" when not configured. */
export function mailerFromAddress(): string {
  return process.env.SMTP_FROM || process.env.SMTP_USER || "";
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
