import type { Database } from "bun:sqlite";
import {
  validateEnvelope,
  validateArgs,
  safeHandlerCall,
  checkSunset,
  handleGet,
  protocolError,
  type OperationModule,
  type OperationResult,
  type ResponseEnvelope,
} from "@opencall/server";
import { authenticate, isAuthError, type OpContext } from "../auth/middleware.ts";
import { getRequiredScopes } from "../auth/scopes.ts";
import { getRegistry as getServiceRegistry } from "../ops/registry.ts";

export type { OpContext };
export type { OperationModule, OperationResult };

const registry = new Map<string, OperationModule>();

export function registerOperations(modules: Map<string, OperationModule>): void {
  for (const [name, mod] of modules) registry.set(name, mod);
}

export function getRegistry(): Map<string, OperationModule> {
  return registry;
}

type Failure = { status: number; body: ResponseEnvelope };

/** Authenticate the caller and check the scopes that `op` needs. */
export function authorize(
  request: Request,
  op: string,
  requestId: string,
  sessionId?: string,
): { ok: true; ctx: OpContext } | { ok: false; error: Failure } {
  const authResult = authenticate(request);
  if (isAuthError(authResult)) {
    authResult.body.requestId = requestId;
    authResult.body.sessionId = sessionId;
    return { ok: false, error: authResult };
  }

  const missing = getRequiredScopes(op).filter((s) => !authResult.scopes.includes(s));
  if (missing.length > 0) {
    return {
      ok: false,
      error: {
        status: 403,
        body: {
          requestId,
          sessionId,
          state: "error",
          error: {
            code: "INSUFFICIENT_SCOPES",
            message: `Missing required scopes: ${missing.join(", ")}`,
            cause: { missing },
          },
        },
      },
    };
  }
  return { ok: true, ctx: { ...authResult, requestId, sessionId } };
}

/** The operation that `POST /ops/{path}/{version}` names, if it is one. */
export function operationAt(pathname: string): string | undefined {
  const match = pathname.match(/^\/ops\/([^/.]+(?:\/[^/.]+)*)\/(v[1-9]\d*)$/);
  return match ? `${match[1]!.replaceAll("/", ".")}:${match[2]}` : undefined;
}

/** Answer GET /ops/{path}/{version}/{arg}... Undefined for any other request. */
export async function dispatchGet(
  request: Request,
  db: Database,
): Promise<{ response: Response; ctx?: OpContext } | undefined> {
  // The library passes handlers (input, context). Ours also take the database.
  const modules = new Map(
    [...registry].map(([op, mod]): [string, OperationModule] => [
      op,
      { ...mod, handler: (input: unknown, ctx: unknown) => mod.handler(input, ctx, db) },
    ]),
  );
  let ctx: OpContext | undefined;
  const result = await handleGet(request, { registry: getServiceRegistry(), modules }, {
    authorize: (entry, requestId) => {
      const auth = authorize(request, entry.op, requestId);
      if (!auth.ok) return auth;
      ctx = auth.ctx;
      return { ok: true, context: ctx };
    },
  });
  return result && { response: new Response(result.body, result), ctx };
}

/** `pathOp` is the operation named by the address, for POST /ops/{path}/{version}. */
export async function dispatch(
  request: Request,
  db: Database,
  pathOp?: string,
): Promise<{ status: number; body: ResponseEnvelope; ctx?: OpContext }> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return protocolError("INVALID_ENVELOPE", "Request body must be valid JSON", 400);
  }

  if (pathOp && rawBody !== null && typeof rawBody === "object") {
    const { op = pathOp } = rawBody as { op?: unknown };
    if (op !== pathOp) {
      return protocolError("INVALID_REQUEST", "'op' does not match the address", 400);
    }
    rawBody = { ...rawBody, op };
  }

  const envResult = validateEnvelope(rawBody);
  if (!envResult.ok) return envResult.error;

  const { envelope } = envResult;
  const requestId = envelope.ctx?.requestId ?? crypto.randomUUID();
  const sessionId = envelope.ctx?.sessionId;

  const operation = registry.get(envelope.op);
  if (!operation) {
    return {
      status: 400,
      body: {
        requestId,
        sessionId,
        state: "error",
        error: { code: "UNKNOWN_OPERATION", message: `Unknown operation: ${envelope.op}` },
      },
    };
  }

  const auth = authorize(request, envelope.op, requestId, sessionId);
  if (!auth.ok) return auth.error;
  const { ctx } = auth;

  const argsResult = validateArgs(operation, envelope.args, requestId, sessionId);
  if (!argsResult.ok) return argsResult.error;

  const sunsetResult = checkSunset(operation, envelope.op, requestId, sessionId);
  if (sunsetResult) return sunsetResult;

  const result = await safeHandlerCall(
    operation.handler,
    [argsResult.data, ctx, db],
    requestId,
    sessionId,
  );
  return { ...result, ctx };
}
