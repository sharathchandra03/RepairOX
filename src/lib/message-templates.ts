/* WhatsApp message templates (Settings → Integrations → WhatsApp).
   A template is plain text with {placeholders}. Unknown placeholders are left
   as typed so a typo is visible in the preview instead of silently vanishing. */
export const TEMPLATE_TOKENS = ["customer", "number", "amount", "store", "link", "note"] as const;
export type TemplateToken = (typeof TEMPLATE_TOKENS)[number];

export function fillTemplate(tpl: string, vars: Partial<Record<TemplateToken, string>>): string {
  const out = tpl.replace(/\{(\w+)\}/g, (m, k: string) => {
    if (!(TEMPLATE_TOKENS as readonly string[]).includes(k)) return m;
    return vars[k as TemplateToken] ?? "";
  });
  // "Hi , your…" when the customer is unknown → "Hi, your…"
  return out.replace(/ +,/g, ",").replace(/[ \t]+\n/g, "\n").trim();
}
