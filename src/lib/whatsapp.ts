import "server-only";

/**
 * WhatsApp alerts through the WhatsApp Business Cloud API (Meta).
 * Set WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID to send for real. Messages go out as an approved
 * template (WHATSAPP_TEMPLATE, default "school_update") with four body values: school, title, details, link.
 * Without the keys the app runs in demo mode: alerts are queued and logged as "demo" but nothing is sent.
 */
export const whatsappEnabled = () => Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);

/** Normalise a phone number to WhatsApp's international digits (923001234567). Local numbers use WHATSAPP_DEFAULT_COUNTRY (92). */
export function toWhatsAppNumber(raw: string, country = process.env.WHATSAPP_DEFAULT_COUNTRY || "92"): string | null {
  const s = raw.trim();
  if (!s) return null;
  let d = s.replace(/[^\d]/g, "");
  if (s.startsWith("+")) {
    /* already international */
  } else if (d.startsWith("00")) d = d.slice(2);
  else if (d.startsWith("0")) d = country + d.slice(1);
  else if (country === "92" && d.length === 10 && d.startsWith("3")) d = country + d;
  return /^[1-9]\d{9,14}$/.test(d) ? d : null;
}

/** Template values may not hold new lines, tabs or long runs of spaces, and must not be empty. */
export function templateText(s: string, max: number) {
  const t = s.replace(/[\r\n\t]+/g, " · ").replace(/ {2,}/g, " ").trim();
  return (t.length > max ? `${t.slice(0, max - 1)}…` : t) || "-";
}

export type SendResult = { status: "sent" | "demo" | "failed"; error?: string; id?: string; permanent?: boolean };

export async function sendWhatsApp(to: string, v: { school: string; title: string; body: string; link: string }): Promise<SendResult> {
  const number = toWhatsAppNumber(to);
  if (!number) return { status: "failed", error: "Not a valid phone number", permanent: true };
  if (!whatsappEnabled()) return { status: "demo" };
  const version = process.env.WHATSAPP_API_VERSION || "v23.0";
  try {
    const res = await fetch(`https://graph.facebook.com/${version}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: number,
        type: "template",
        template: {
          name: process.env.WHATSAPP_TEMPLATE || "school_update",
          language: { code: process.env.WHATSAPP_TEMPLATE_LANG || "en" },
          components: [{
            type: "body",
            parameters: [
              { type: "text", text: templateText(v.school, 60) },
              { type: "text", text: templateText(v.title, 120) },
              { type: "text", text: templateText(v.body, 600) },
              { type: "text", text: templateText(v.link, 200) },
            ],
          }],
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string; code?: number } };
    if (res.ok && json.messages?.[0]?.id) return { status: "sent", id: json.messages[0].id };
    const msg = json.error?.message ?? `HTTP ${res.status}`;
    // 4xx other than rate limits will not succeed on retry (bad number, template not approved, no opt-in)
    return { status: "failed", error: msg.slice(0, 300), permanent: res.status >= 400 && res.status < 500 && res.status !== 429 };
  } catch (e) {
    return { status: "failed", error: (e instanceof Error ? e.message : String(e)).slice(0, 300) };
  }
}
