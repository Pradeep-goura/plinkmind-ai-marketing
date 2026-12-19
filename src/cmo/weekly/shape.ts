// Forgiving readers for AI answers. Weaker models leave fields out, or send one object or plain strings for a list.
import { z } from "zod";
import { asList, asText } from "@/ads/ai";

/** Any value that may be missing, so one forgotten field does not throw the whole answer away. */
export const any = () => z.unknown().default("");
export const text = any().transform(asText);
export const list = any().transform(asList);

export const rows = <T extends z.ZodRawShape>(shape: T, main: string, max: number) =>
  any()
    .transform((v) => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]).slice(0, max).map((x) => (x && typeof x === "object" ? x : { [main]: x })))
    .pipe(z.array(z.object(shape)));
