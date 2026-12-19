// Shared wrapper for API routes: consistent errors, validation and no secret leaks.
import { NextResponse, type NextRequest } from "next/server";
import { ZodError, type ZodType } from "zod";
import { LlmError } from "@/ai/llm";
import { DatabaseBusyError } from "@/db/lock";

export class ApiError extends Error {
  constructor(public status: number, message: string, public code = "ERROR") {
    super(message);
  }
}

export const notFound = (what = "Item") => new ApiError(404, `${what} not found.`, "NOT_FOUND");

type Ctx<P> = { params: Promise<P> };

export function route<P = Record<string, string>>(fn: (req: NextRequest, params: P) => Promise<unknown>) {
  return async (req: NextRequest, ctx: Ctx<P>) => {
    try {
      const params = ctx?.params ? await ctx.params : ({} as P);
      const result = await fn(req, params);
      if (result instanceof Response) return result;
      return NextResponse.json(result ?? { ok: true });
    } catch (err) {
      return errorResponse(err);
    }
  };
}

export function errorResponse(err: unknown) {
  if (err instanceof ApiError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  if (err instanceof ZodError) {
    const first = err.issues[0];
    const where = first?.path?.length ? `${first.path.join(".")}: ` : "";
    return NextResponse.json({ error: `${where}${first?.message ?? "Invalid input."}`, code: "VALIDATION" }, { status: 400 });
  }
  if (err instanceof LlmError) {
    const status = err.code === "NOT_CONFIGURED" ? 400 : 502;
    return NextResponse.json({ error: err.message, code: `LLM_${err.code}` }, { status });
  }
  if (err instanceof DatabaseBusyError) return NextResponse.json({ error: err.message, code: "DATABASE_BUSY" }, { status: 503 });
  console.error("[api]", err instanceof Error ? err.message : "Unknown error", err instanceof Error && err.cause instanceof Error ? `(${err.cause.message})` : "");
  return NextResponse.json({ error: "The server could not complete this request. Check the server log.", code: "SERVER_ERROR" }, { status: 500 });
}

export async function parseBody<T>(req: NextRequest, schema: ZodType<T>): Promise<T> {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    throw new ApiError(400, "The request body must be valid JSON.", "VALIDATION");
  }
  return schema.parse(json);
}
