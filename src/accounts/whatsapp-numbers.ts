// Which workspace a WhatsApp business number belongs to. Meta sends every workspace's messages to the same
// webhook, so the phone number id in each message decides whose workspace handles it.
import { and, eq, ne } from "drizzle-orm";
import { getMainDb } from "@/db/main";
import { whatsappNumbers, workspaces } from "@/db/main-schema";
import { ApiError } from "@/lib/api-error";
import { getWhatsAppConfig } from "@/lib/settings";
import { OWNER, currentWorkspace, isWorkspaceId, runInWorkspace, type Workspace } from "@/workspace/context";

/**
 * The workspace whose saved WhatsApp number this is, or null. A number nobody saved goes to the owner only when it
 * is the owner's own number (from `.env.local` or the owner's Settings); any other number is ignored.
 */
export async function workspaceForWhatsApp(phoneNumberId: string): Promise<Workspace | null> {
  if (!phoneNumberId) return null;
  const db = await getMainDb();
  const [row] = await db
    .select({ id: workspaces.id, name: workspaces.name, isOwner: workspaces.isOwner, status: workspaces.status })
    .from(whatsappNumbers)
    .innerJoin(workspaces, eq(workspaces.id, whatsappNumbers.workspaceId))
    .where(eq(whatsappNumbers.phoneNumberId, phoneNumberId));
  if (row) {
    if (row.status !== "active") return null;
    if (row.isOwner) return row.id === OWNER.id ? OWNER : null;
    return isWorkspaceId(row.id) ? { id: row.id, owner: false, name: row.name } : null;
  }
  const owner = await runInWorkspace(OWNER, () => getWhatsAppConfig());
  return owner.phoneNumberId && owner.phoneNumberId === phoneNumberId ? OWNER : null;
}

/** Workspaces with a saved WhatsApp number, the owner first: the ones Meta's address check may be for. */
export async function whatsAppWorkspaces(): Promise<Workspace[]> {
  const db = await getMainDb();
  const rows = await db
    .selectDistinct({ id: workspaces.id, name: workspaces.name })
    .from(whatsappNumbers)
    .innerJoin(workspaces, eq(workspaces.id, whatsappNumbers.workspaceId))
    .where(and(eq(workspaces.status, "active"), eq(workspaces.isOwner, false)));
  return [OWNER, ...rows.filter((r) => isWorkspaceId(r.id)).map((r): Workspace => ({ id: r.id, owner: false, name: r.name }))];
}

/**
 * Records the current workspace's WhatsApp number ("" when it has none), replacing the one it had.
 * A number another workspace already uses is refused, so nobody can take over someone else's messages.
 */
export async function saveWhatsAppNumber(phoneNumberId: string): Promise<void> {
  const ws = currentWorkspace();
  const db = await getMainDb();
  const [own] = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, ws.id));
  // The owner's workspace has no row before its account exists; its number still works through the owner fallback.
  if (!own) return;
  if (phoneNumberId) {
    const [other] = await db
      .select({ id: whatsappNumbers.workspaceId })
      .from(whatsappNumbers)
      .where(and(eq(whatsappNumbers.phoneNumberId, phoneNumberId), ne(whatsappNumbers.workspaceId, ws.id)));
    if (other) throw taken();
    // The owner's number may live only in `.env.local`, with no row here: it is the owner's all the same.
    if (!ws.owner && (await runInWorkspace(OWNER, () => getWhatsAppConfig())).phoneNumberId === phoneNumberId) throw taken();
  }
  try {
    await db.transaction(async (tx) => {
      await tx.delete(whatsappNumbers).where(eq(whatsappNumbers.workspaceId, ws.id));
      if (phoneNumberId) await tx.insert(whatsappNumbers).values({ phoneNumberId, workspaceId: ws.id });
    });
  } catch (err) {
    // Another workspace saved the same number a moment ago: the database lets only one through.
    for (let e = err as { code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
      if (e.code === "23505") throw taken();
    }
    throw err;
  }
}

const taken = () => new ApiError(409, "This WhatsApp number is already connected to another workspace.", "WHATSAPP_NUMBER_TAKEN");
