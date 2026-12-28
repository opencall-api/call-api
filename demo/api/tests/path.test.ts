import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { startServer, stopServer } from "./helpers/server.ts";
import { authenticate } from "./helpers/client.ts";

const BASE_URL = `http://localhost:${process.env.TEST_PORT || 9876}`;
const ITEM = "item-book-010";

let token: string;

beforeAll(async () => {
  await startServer();
  token = (await authenticate()).body.token;
});

afterAll(async () => {
  await stopServer();
});

function send(path: string, init: RequestInit = {}) {
  return fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...init.headers },
  });
}

describe("POST /ops/{path}/{version}", () => {
  test("invokes the operation in the address", async () => {
    const res = await send("/ops/item/get/v1", { method: "POST", body: JSON.stringify({ args: { itemId: ITEM } }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: "complete", result: { id: ITEM } });
  });

  test("rejects an op that does not match the address", async () => {
    const body = JSON.stringify({ op: "item.return:v1", args: { itemId: ITEM } });
    expect((await send("/ops/item/get/v1", { method: "POST", body })).status).toBe(400);
  });

  test("requires a token", async () => {
    const res = await fetch(`${BASE_URL}/ops/item/get/v1`, { method: "POST", body: JSON.stringify({ args: { itemId: ITEM } }) });
    expect(res.status).toBe(401);
  });
});

describe("GET /ops/item/get/v1/{itemId}", () => {
  const url = `/ops/item/get/v1/${ITEM}`;

  test("returns the item, for this browser and origin only", async () => {
    const res = await send(url);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: "complete", result: { id: ITEM } });
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=0");
    expect(res.headers.get("Vary")).toBe("Authorization, Origin");
  });

  test("returns 304 until the item changes", async () => {
    const etag = (await send(url)).headers.get("ETag")!;
    const again = () => send(url, { headers: { "If-None-Match": etag } });
    expect((await again()).status).toBe(304);

    const { getDb } = await import("../src/db/connection.ts");
    getDb().run("UPDATE catalog_items SET available_copies = available_copies - 1 WHERE id = ?", [ITEM]);
    const changed = await again();
    expect(changed.status).toBe(200);
    expect(changed.headers.get("ETag")).not.toBe(etag);
  });

  test("requires a token and the operation's scope", async () => {
    expect((await fetch(`${BASE_URL}${url}`)).status).toBe(401);
    const other = (await authenticate({ scopes: ["patron:read"] })).body.token;
    expect((await send(url, { headers: { Authorization: `Bearer ${other}` } })).status).toBe(403);
  });
});

describe("other GET addresses under /ops/", () => {
  test("an operation that does not allow GET is 405", async () => {
    const res = await send("/ops/item/reserve/v1");
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("POST");
  });

  test("polling and chunks still answer for request ids", async () => {
    expect((await (await send("/ops/unknown")).json()).error.code).toBe("OPERATION_NOT_FOUND");
    expect((await send("/ops/unknown/chunks")).status).toBe(404);
  });

  test("an address that is none of these is 404", async () => {
    expect(await (await send("/ops/a/b/chunks/c")).json()).toEqual({ error: "Not found" });
  });
});
