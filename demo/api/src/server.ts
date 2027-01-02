import { getDb, closeDb } from "./db/connection.ts";
import { buildRegistry, handleRegistryRequest, getOperationModules } from "./ops/registry.ts";
import { dispatch, dispatchGet, operationAt, registerOperations } from "./call/dispatcher.ts";
import { handleHumanAuth, handleAgentAuth } from "./auth/handlers.ts";
import { handlePolling } from "./ops/polling.ts";
import { handleChunks } from "./ops/chunks.ts";
import { incrementApiCalls, incrementPageViews } from "./services/analytics.ts";

// CORS configuration
const ALLOWED_ORIGINS = [
  process.env.APP_URL || "http://localhost:8000",
];

/** Cloudflare adds the last two. Without this, scripts could not read them. */
const EXPOSED_HEADERS = "ETag, Age, CF-Cache-Status";

/**
 * Build CORS headers for a given request origin.
 * Returns empty Access-Control-Allow-Origin if origin is not allowed.
 */
function corsHeaders(origin: string | null): Record<string, string> {
  const allowedOrigin = origin && ALLOWED_ORIGINS.includes(origin) ? origin : "";
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Methods": "POST, GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, If-None-Match",
    "Access-Control-Expose-Headers": EXPOSED_HEADERS,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Max-Age": "86400",
  };
}

/**
 * Add CORS headers to a response.
 */
function withCors(response: Response, origin: string | null): Response {
  const headers = corsHeaders(origin);
  for (const [key, value] of Object.entries(headers)) {
    if (value) response.headers.set(key, value);
  }
  // The headers above depend on Origin, so a cached response is for one origin.
  response.headers.append("Vary", "Origin");
  return response;
}

/**
 * Add CORS headers to the answer to a GET operation call. A `public` answer is the
 * same for every site, so it does not vary by Origin and any CDN can share it.
 * (Cloudflare still keeps a copy per Origin: its default cache key includes it.)
 */
function withGetCors(response: Response, origin: string | null): Response {
  if (!response.headers.get("Cache-Control")?.startsWith("public")) {
    return withCors(response, origin);
  }
  response.headers.set("Access-Control-Allow-Origin", "*");
  response.headers.set("Access-Control-Expose-Headers", EXPOSED_HEADERS);
  return response;
}

export async function startServer() {
  const db = getDb();

  // Build registry at boot time (scans operation modules)
  await buildRegistry();

  // Register operation modules with the dispatcher
  const modules = getOperationModules();
  // Convert to the right type for registerOperations
  registerOperations(modules as any);

  const port = parseInt(process.env.PORT || "8080", 10);

  const server = Bun.serve({
    port,
    async fetch(request) {
      const url = new URL(request.url);
      const path = url.pathname;
      const origin = request.headers.get("Origin");

      // Handle OPTIONS preflight for CORS
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: corsHeaders(origin),
        });
      }

      // Route: GET /ops/{path}/{version}/{arg}... (read-only operations)
      const answered = await dispatchGet(request, db);
      if (answered) {
        if (answered.ctx?.analyticsId && answered.ctx.tokenType) {
          incrementApiCalls(answered.ctx.analyticsId, answered.ctx.tokenType);
        }
        return withGetCors(answered.response, origin);
      }

      // Route: POST /call and POST /ops/{path}/{version}
      const pathOp = operationAt(path);
      if ((path === "/call" || pathOp) && request.method === "POST") {
        const result = await dispatch(request, db, pathOp);
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        // Add Location header for 303 redirects
        if (result.status === 303 && result.body.location?.uri) {
          headers["Location"] = result.body.location.uri;
        }
        // Fire-and-forget: increment API call analytics
        if (result.ctx?.analyticsId && result.ctx.tokenType) {
          incrementApiCalls(result.ctx.analyticsId, result.ctx.tokenType);
        }
        return withCors(new Response(JSON.stringify(result.body), {
          status: result.status,
          headers,
        }), origin);
      }

      // Route: GET /call -> 405
      if (path === "/call" && request.method === "GET") {
        return withCors(new Response(
          JSON.stringify({
            requestId: crypto.randomUUID(),
            state: "error",
            error: { code: "METHOD_NOT_ALLOWED", message: "Use POST /call to invoke operations" },
          }),
          { status: 405, headers: { "Content-Type": "application/json", "Allow": "POST" } }
        ), origin);
      }

      // Route: GET /.well-known/ops
      if (path === "/.well-known/ops" && request.method === "GET") {
        return withCors(await handleRegistryRequest(request), origin);
      }

      // Route: POST /auth
      if (path === "/auth" && request.method === "POST") {
        return withCors(await handleHumanAuth(request, db), origin);
      }

      // Route: POST /auth/agent
      if (path === "/auth/agent" && request.method === "POST") {
        return withCors(await handleAgentAuth(request, db), origin);
      }

      // Route: GET /ops/:requestId/chunks (chunked retrieval)
      const chunksOf = path.match(/^\/ops\/([^/]+)\/chunks$/)?.[1];
      if (chunksOf && request.method === "GET") {
        return withCors(await handleChunks(chunksOf, url.searchParams.get("cursor")), origin);
      }

      // Route: GET /ops/:requestId (polling for async operation status)
      const polled = path.match(/^\/ops\/([^/]+)$/)?.[1];
      if (polled && request.method === "GET") {
        return withCors(await handlePolling(polled), origin);
      }

      // Route: POST /admin/pageview (fire-and-forget analytics from app server)
      if (path === "/admin/pageview" && request.method === "POST") {
        try {
          const body = await request.json() as { visitorId?: string };
          if (body.visitorId) {
            incrementPageViews(body.visitorId);
          }
        } catch {
          // Fire-and-forget — ignore errors
        }
        return withCors(new Response(null, { status: 204 }), origin);
      }

      // Route: POST /admin/reset
      if (path === "/admin/reset" && request.method === "POST") {
        const adminSecret = process.env.ADMIN_SECRET;
        const authHeader = request.headers.get("Authorization");
        if (!adminSecret || authHeader !== `Bearer ${adminSecret}`) {
          return withCors(new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }), origin);
        }
        // Import and run reset
        const { resetDatabase } = await import("./db/reset.ts");
        resetDatabase(db);
        return withCors(new Response(JSON.stringify({ message: "Database reset complete" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }), origin);
      }

      // 404 for everything else
      return withCors(new Response(JSON.stringify({ error: "Not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }), origin);
    },
  });

  console.log(`API server listening on port ${port}`);
  return server;
}

// Auto-start if this is the main module
if (import.meta.main) {
  startServer();
}
