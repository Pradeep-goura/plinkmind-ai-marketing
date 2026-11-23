// Meta calls this address with WhatsApp messages. It is public, so every call must carry Meta's signature.
import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/crypto";
import { getWhatsAppConfig } from "@/lib/settings";
import { handleInbound } from "@/cmo/concierge";
import { parseInbound, validSignature } from "@/cmo/whatsapp";

/** Meta checks the address once, when it is saved in the app dashboard. */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const cfg = await getWhatsAppConfig();
  if (p.get("hub.mode") === "subscribe" && cfg.verifyToken && safeEqual(p.get("hub.verify_token") ?? "", cfg.verifyToken)) {
    return new NextResponse(p.get("hub.challenge") ?? "", { status: 200, headers: { "content-type": "text/plain" } });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  const cfg = await getWhatsAppConfig();
  if (!validSignature(raw, req.headers.get("x-hub-signature-256"), cfg.appSecret)) return new NextResponse("Bad signature", { status: 401 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new NextResponse("Bad request", { status: 400 });
  }
  // Meta wants a quick answer, so messages are handled after replying.
  const messages = parseInbound(body);
  void (async () => {
    for (const m of messages) await handleInbound(m).catch((err) => console.error("[whatsapp]", err instanceof Error ? err.message : err));
  })();
  return NextResponse.json({ ok: true });
}
