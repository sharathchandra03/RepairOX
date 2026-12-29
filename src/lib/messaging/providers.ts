import "server-only";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — per-company sending channels. SERVER ONLY.
     Email     any SMTP account (Gmail, Outlook, Zoho, Brevo, SES…)
     WhatsApp  Meta WhatsApp Cloud API (approved template message)
     SMS       MSG91 (DLT template through the Flow API)
   Each company enters its own credentials in Automated Bills → Channels.
   ────────────────────────────────────────────────────────────────────────── */
import dns from "dns/promises";
import net from "net";
import nodemailer from "nodemailer";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret, encryptSecret } from "./crypto";
import { TEMPLATE_BODY, type ChannelKey } from "@/lib/automated-bills";

export type EmailCfg = { host: string; port: number; user: string; pass: string; from: string };
export type WhatsAppCfg = { phoneNumberId: string; token: string; templateName: string; templateLang: string };
export type SmsCfg = { authKey: string; templateId: string };
export type OrgChannels = { email: EmailCfg | null; whatsapp: WhatsAppCfg | null; sms: SmsCfg | null };

/** The six values every message template receives, in this order. */
export type TemplateVars = { name: string; number: string; amount: string; store: string; due: string; link: string };
const ORDER: (keyof TemplateVars)[] = ["name", "number", "amount", "store", "due", "link"];

export { TEMPLATE_BODY };

/* ─── Storage ─────────────────────────────────────────────────────────── */

type Row = { email?: any; whatsapp?: any; sms?: any } | null;

export function readChannels(row: Row): OrgChannels {
  const e = row?.email ?? {}, w = row?.whatsapp ?? {}, s = row?.sms ?? {};
  const email = e.host && e.user && e.pass && e.from
    ? { host: String(e.host), port: Number(e.port) || 587, user: String(e.user), pass: decryptSecret(e.pass), from: String(e.from) } : null;
  const whatsapp = w.phoneNumberId && w.token && w.templateName
    ? { phoneNumberId: String(w.phoneNumberId), token: decryptSecret(w.token), templateName: String(w.templateName), templateLang: String(w.templateLang || "en") } : null;
  const sms = s.authKey && s.templateId ? { authKey: decryptSecret(s.authKey), templateId: String(s.templateId) } : null;
  return {
    email: email && email.pass ? email : null,
    whatsapp: whatsapp && whatsapp.token ? whatsapp : null,
    sms: sms && sms.authKey ? sms : null,
  };
}

export async function loadChannels(admin: SupabaseClient, orgId: string): Promise<OrgChannels> {
  const { data } = await admin.from("organization_messaging").select("email, whatsapp, sms").eq("organization_id", orgId).maybeSingle();
  return readChannels(data as Row);
}

/** What the browser may see: never a secret, only whether one is stored. */
export function maskedChannels(row: Row) {
  const e = row?.email ?? {}, w = row?.whatsapp ?? {}, s = row?.sms ?? {};
  return {
    email: { host: e.host ?? "", port: e.port ?? 587, user: e.user ?? "", from: e.from ?? "", hasPassword: !!e.pass },
    whatsapp: { phoneNumberId: w.phoneNumberId ?? "", templateName: w.templateName ?? "", templateLang: w.templateLang ?? "en", hasToken: !!w.token },
    sms: { templateId: s.templateId ?? "", hasAuthKey: !!s.authKey },
  };
}

/** Merge a settings form into the stored row. A blank secret keeps the stored one. */
export function mergeChannelInput(current: Row, input: Record<string, any>): { email: any; whatsapp: any; sms: any } | { error: string } {
  const out = { email: { ...(current?.email ?? {}) }, whatsapp: { ...(current?.whatsapp ?? {}) }, sms: { ...(current?.sms ?? {}) } };
  const t = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  if (input.email && typeof input.email === "object") {
    const e = input.email;
    const host = t(e.host), user = t(e.user), from = t(e.from), pass = typeof e.password === "string" ? e.password : "";
    const port = Number(e.port);
    if (!host && !user && !from && !pass) out.email = {};
    else {
      if (!host || !user || !from) return { error: "Email needs the server, the login and the From address." };
      if (!(port > 0 && port < 65536)) return { error: "Enter a valid email port (465 or 587)." };
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(from)) return { error: "The From address is not a valid email." };
      out.email = { host, port, user, from, pass: pass ? encryptSecret(pass) : out.email.pass };
      if (!out.email.pass) return { error: "Enter the email password (or app password)." };
    }
  }
  if (input.whatsapp && typeof input.whatsapp === "object") {
    const w = input.whatsapp;
    const phoneNumberId = t(w.phoneNumberId, 40), templateName = t(w.templateName, 100), templateLang = t(w.templateLang, 10) || "en";
    const token = typeof w.token === "string" ? w.token.trim() : "";
    if (!phoneNumberId && !templateName && !token) out.whatsapp = {};
    else {
      if (!/^\d{5,25}$/.test(phoneNumberId)) return { error: "WhatsApp Phone number ID should be digits only." };
      if (!/^[a-z0-9_]{1,100}$/.test(templateName)) return { error: "Template name uses lowercase letters, numbers and underscores only." };
      out.whatsapp = { phoneNumberId, templateName, templateLang, token: token ? encryptSecret(token) : out.whatsapp.token };
      if (!out.whatsapp.token) return { error: "Enter the WhatsApp access token." };
    }
  }
  if (input.sms && typeof input.sms === "object") {
    const s = input.sms;
    const templateId = t(s.templateId, 60);
    const authKey = typeof s.authKey === "string" ? s.authKey.trim() : "";
    if (!templateId && !authKey) out.sms = {};
    else {
      if (!templateId) return { error: "Enter the SMS template ID." };
      out.sms = { templateId, authKey: authKey ? encryptSecret(authKey) : out.sms.authKey };
      if (!out.sms.authKey) return { error: "Enter the SMS auth key." };
    }
  }
  return out;
}

/* ─── SSRF guard for the customer-supplied SMTP host ──────────────────── */

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const l = ip.toLowerCase();
  return l === "::1" || l === "::" || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe80") || l.startsWith("::ffff:");
}
async function assertPublicHost(host: string): Promise<void> {
  if (!host.includes(".") || /^localhost$/i.test(host)) throw new Error("That email server address isn't allowed.");
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (addrs.length === 0 || addrs.some((a) => isPrivateIp(a.address))) throw new Error("That email server address isn't allowed.");
}

/* ─── Senders ─────────────────────────────────────────────────────────── */

export type SendResult = { ok: true } | { ok: false; error: string };
const clip = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").slice(0, 300);

export async function sendEmailWith(cfg: EmailCfg, mail: { to: string; subject: string; text: string; html: string; fromName?: string; replyTo?: string }): Promise<SendResult> {
  try {
    await assertPublicHost(cfg.host);
    const tx = nodemailer.createTransport({
      host: cfg.host, port: cfg.port, secure: cfg.port === 465, auth: { user: cfg.user, pass: cfg.pass },
      connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
    });
    const from = mail.fromName ? `"${mail.fromName.replace(/["\r\n]/g, "")}" <${cfg.from}>` : cfg.from;
    await tx.sendMail({ from, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html, replyTo: mail.replyTo || undefined });
    return { ok: true };
  } catch (e: any) {
    const m = clip(e?.message);
    if (/Invalid login|535|auth/i.test(m)) return { ok: false, error: `The email server refused the login. For Gmail or Outlook use an App Password, not your normal password. (${m})` };
    return { ok: false, error: `Email failed: ${m}` };
  }
}

export async function sendWhatsAppWith(cfg: WhatsAppCfg, toDigits: string, v: TemplateVars): Promise<SendResult> {
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.phoneNumberId)}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp", to: toDigits, type: "template",
        template: {
          name: cfg.templateName, language: { code: cfg.templateLang },
          components: [{ type: "body", parameters: ORDER.map((k) => ({ type: "text", text: v[k].replace(/[\n\r\t]+/g, " ").slice(0, 900) || "-" })) }],
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: `WhatsApp refused it: ${clip(j?.error?.message ?? res.status)}` };
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: `WhatsApp failed: ${clip(e?.message)}` };
  }
}

export async function sendSmsWith(cfg: SmsCfg, toDigits: string, v: TemplateVars): Promise<SendResult> {
  try {
    const recipient: Record<string, string> = { mobiles: toDigits };
    ORDER.forEach((k, i) => { recipient[`var${i + 1}`] = v[k].slice(0, 200); });
    const res = await fetch("https://control.msg91.com/api/v5/flow", {
      method: "POST",
      headers: { authkey: cfg.authKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ template_id: cfg.templateId, short_url: "0", recipients: [recipient] }),
      signal: AbortSignal.timeout(15_000),
    });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok || j?.type === "error") return { ok: false, error: `SMS refused it: ${clip(j?.message ?? res.status)}` };
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: `SMS failed: ${clip(e?.message)}` };
  }
}

export const CHANNEL_LABEL: Record<ChannelKey, string> = { email: "Email", whatsapp: "WhatsApp", sms: "SMS" };
