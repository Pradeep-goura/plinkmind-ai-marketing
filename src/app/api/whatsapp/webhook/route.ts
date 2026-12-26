// Meta calls this address with WhatsApp messages. It is public, so every call must carry Meta's signature.
// One address serves every workspace: the business phone number id in each message names the workspace, and the
// call must be signed with that workspace's Meta app secret. Messages for a number no workspace saved are ignored.
import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/crypto";
import { captureError } from "@/lib/errors";
import { getWhatsAppConfig } from "@/lib/settings";
import { handleInbound } from "@/cmo/concierge";
import { inboundByNumber, validSignature, type Inbound } from "@/cmo/whatsapp";
import { whatsAppWorkspaces, workspaceForWhatsApp } from "@/accounts/whatsapp-numbers";
import { OWNER, runInWorkspace, type Workspace } from "@/workspace/context";

const configOf = (ws: Workspace) => runInWorkspace(ws, () => getWhatsAppConfig());

/** Meta checks the address once, when it is saved in the app dashboard. The token says which workspace saved it. */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const given = p.get("hub.verify_token") ?? "";
  if (p.get("hub.mode") === "subscribe" && given) {
    for (const ws of await whatsAppWorkspaces()) {
      const cfg = await configOf(ws);
      if (cfg.verifyToken && safeEqual(given, cfg.verifyToken)) {
        return new NextResponse(p.get("hub.challenge") ?? "", { status: 200, headers: { "content-type": "text/plain" } });
      }
    }
  }
  return new NextResponse("Forbidden", { status: 403 });
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  const signature = req.headers.get("x-hub-signature-256");
  let body: unknown;
  let parsed = true;
  try {
    body = JSON.parse(raw);
  } catch {
    parsed = false;
  }

  // The number is read before the signature is checked only to know whose secret to check it with.
  const targets = new Map<string, { ws: Workspace; messages: Inbound[] }>();
  let ignored = 0;
  for (const [number, messages] of parsed ? inboundByNumber(body) : new Map<string, Inbound[]>()) {
    const ws = number ? await workspaceForWhatsApp(number) : null;
    if (!ws) {
      ignored += messages.length;
      continue;
    }
    const target = targets.get(ws.id) ?? { ws, messages: [] };
    target.messages.push(...messages);
    targets.set(ws.id, target);
  }
  if (ignored) console.warn(`[whatsapp] Ignored ${ignored} message(s) sent to a number that no workspace has saved.`);

  if (!targets.size) {
    // Nothing for any workspace. The call is still checked with the owner's secret, so a bad call gets the same
    // answer as before, but nothing reaches the owner.
    const cfg = await configOf(OWNER);
    if (!validSignature(raw, signature, cfg.appSecret)) return new NextResponse("Bad signature", { status: 401 });
    if (!parsed) return new NextResponse("Bad request", { status: 400 });
    return NextResponse.json({ ok: true });
  }
  for (const { ws } of targets.values()) {
    const cfg = await configOf(ws);
    if (!validSignature(raw, signature, cfg.appSecret)) return new NextResponse("Bad signature", { status: 401 });
  }

  // Meta wants a quick answer, so messages are handled after replying, each in its own workspace, which stays
  // held until they are done.
  for (const { ws, messages } of targets.values()) {
    if (!messages.length) continue;
    void runInWorkspace(ws, async () => {
      for (const m of messages) await handleInbound(m).catch((err) => captureError(err, "whatsapp", ws.id));
    });
  }
  return NextResponse.json({ ok: true });
}
