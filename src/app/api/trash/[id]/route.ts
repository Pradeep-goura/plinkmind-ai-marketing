import { z } from "zod";
import { notFound, route } from "@/lib/api";
import { restore } from "@/services/trash";

/** Undo: puts a deleted thing back. */
export const POST = route<{ id: string }>(async (_req, { id }) => {
  if (!z.string().uuid().safeParse(id).success) throw notFound();
  return restore(id);
});
