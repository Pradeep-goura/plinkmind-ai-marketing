// Shared wrapper for API routes: consistent errors, validation and no secret leaks.
import { NextResponse, type NextRequest } from "next/server";
import { ZodError, type ZodType } from "zod";
import { LlmError } from "@/ai/llm";
import { DatabaseBusyError } from "@/db/lock";
import { isAdminUser } from "@/accounts/accounts";
import { currentSession, runWithSession, sessionFromRequest } from "@/accounts/session";
import { runInWorkspace } from "@/workspace/context";

export class ApiError extends Error {
  constructor(public status: number, message: string, public code = "ERROR") {
    super(message);
  }
}

export const notFound = (what = "Item") => new ApiError(404, `${what} not found.`, "NOT_FOUND");

type Ctx<P> = { params: Promise<P> };

/**
 * Wraps an API route that needs a login. It checks the session against the main database and runs the
 * handler inside the user's workspace, so the database, settings and files are that workspace's.
 */
export function route<P = Record<string, string>>(fn: (req: NextRequest, params: P) => Promise<unknown>) {
  return async (req: NextRequest, ctx: Ctx<P>) => {
    try {
      const session = await sessionFromRequest(req);
      if (!session) return NextResponse.json({ error: "Log in to continue.", code: "UNAUTHORIZED" }, { status: 401 });
      return await runInWorkspace(session.workspace, () => runWithSession(session, () => handle(fn, req, ctx)));
    } catch (err) {
      return errorResponse(err);
    }
  };
}

/**
 * Wraps an API route that is open without a login: login, sign-up, logout and callbacks that prove
 * themselves. It runs outside any workspace; a handler that needs one enters it with `runInWorkspace`.
 */
export function publicRoute<P = Record<string, string>>(fn: (req: NextRequest, params: P) => Promise<unknown>) {
  return async (req: NextRequest, ctx: Ctx<P>) => {
    try {
      return await handle(fn, req, ctx);
    } catch (err) {
      return errorResponse(err);
    }
  };
}

async function handle<P>(fn: (req: NextRequest, params: P) => Promise<unknown>, req: NextRequest, ctx: Ctx<P>) {
  const params = ctx?.params ? await ctx.params : ({} as P);
  const result = await fn(req, params);
  if (result instanceof Response) return result;
  return NextResponse.json(result ?? { ok: true });
}

/** Throws 403 unless the logged-in user is the server's admin. Use inside `route()`. */
export async function requireAdmin(): Promise<void> {
  const session = currentSession();
  if (!session || !(await isAdminUser(session.userId))) {
    throw new ApiError(403, "Only the admin can do this.", "FORBIDDEN");
  }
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
