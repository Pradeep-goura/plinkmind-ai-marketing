import { getDb, schema } from "@/db";

type Entry = {
  action: string;
  detail?: string;
  level?: "info" | "warn" | "error";
  actor?: string;
  workflowId?: string | null;
  taskId?: string | null;
};

/** Writes to the execution log and audit trail. Never pass secrets here. */
export async function logActivity(entry: Entry) {
  const db = await getDb();
  await db.insert(schema.activityLog).values({
    action: entry.action,
    detail: entry.detail ?? "",
    level: entry.level ?? "info",
    actor: entry.actor ?? "system",
    workflowId: entry.workflowId ?? null,
    taskId: entry.taskId ?? null,
  });
}
