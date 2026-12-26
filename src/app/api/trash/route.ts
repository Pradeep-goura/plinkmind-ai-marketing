import { route } from "@/lib/api";
import { KEEP_DAYS, listTrash } from "@/services/trash";

export const GET = route(async () => ({ keepDays: KEEP_DAYS, items: await listTrash() }));
