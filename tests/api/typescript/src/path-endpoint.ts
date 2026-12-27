import { formatGetResponse, matchGet, type GetResponse } from "@opencall/server";
import type { RegistryEntry } from "@opencall/types";
import type { Registry } from "./registry";
import { handleCall } from "./router";

// Path addresses: POST /ops/{path}/{version} for every operation, and
// GET /ops/{path}/{version}/{arg}... for those with a `get` block.

function toResponse({ status, headers, body }: GetResponse): Response {
  return new Response(body, { status, headers });
}

/**
 * Answer a GET or HEAD operation call, or refuse a bad address. Returns
 * undefined for anything else.
 */
export function handlePathAddress(req: Request, registry: Registry): Response | undefined {
  // This registry has an older, flatter shape. It has every field used here.
  const operations = registry.operations as unknown as RegistryEntry[];
  const match = matchGet(req, { operations });
  if (match.kind === "none") return undefined;
  if (match.kind === "error") return toResponse(match.response);

  const result = handleCall(
    { op: match.entry.op, args: match.args, ctx: { requestId: match.requestId } },
    req.headers.get("authorization"),
  );
  return toResponse(
    formatGetResponse(match.entry, result, {
      method: req.method,
      ifNoneMatch: req.headers.get("if-none-match"),
    }),
  );
}

/** The operation that a POST address names, or undefined for another route. */
export function operationAt(pathname: string): string | undefined {
  const match = pathname.match(/^\/ops\/([^/.]+(?:\/[^/.]+)*)\/(v[1-9]\d*)$/);
  return match ? `${match[1]!.replaceAll("/", ".")}:${match[2]}` : undefined;
}
