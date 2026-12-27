import { beforeAll, describe, expect, test } from "bun:test";
import { connect } from "node:net";
import { API_URL, getRegistry } from "./helpers/client";
import { callWithAuth, generateToken, MASTER_TOKEN, registerToken } from "./helpers/auth";

const NO_STORE = "no-store";

function send(path: string, init: RequestInit & { token?: string | null } = {}) {
  const { token = MASTER_TOKEN, headers, ...rest } = init;
  return fetch(`${API_URL}${path}`, {
    ...rest,
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...headers },
  });
}

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return send(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

/** Send a path as written. fetch() would resolve ".." before sending it. */
function rawGet(path: string): Promise<{ status: number; head: string }> {
  const { hostname, port } = new URL(API_URL);
  return new Promise((resolve, reject) => {
    let data = "";
    const socket = connect(Number(port), hostname, () => {
      socket.write(
        `GET ${path} HTTP/1.1\r\nHost: ${hostname}:${port}\r\n` +
          `Authorization: Bearer ${MASTER_TOKEN}\r\nConnection: close\r\n\r\n`,
      );
    });
    socket.on("data", (chunk) => (data += chunk));
    socket.on("error", reject);
    socket.on("close", () =>
      resolve({
        status: Number(data.split(" ")[1]),
        head: data.split("\r\n\r\n")[0]!.toLowerCase(),
      }),
    );
  });
}

let id: string;
let url: string;

async function createTodo(title: string): Promise<string> {
  const { body } = await callWithAuth("todos.create:v1", { title }, { idempotencyKey: crypto.randomUUID() });
  return (body.result as { id: string }).id;
}

beforeAll(async () => {
  await registerToken(MASTER_TOKEN, ["todos:read", "todos:write", "reports:read"]);
  id = await createTodo("Path endpoint");
  url = `/ops/todos/get/v1/${id}`;
});

describe("Path endpoint (REQ-PATH)", () => {
  test("the registry declares it", async () => {
    const { body } = await getRegistry();
    expect((body as unknown as { endpoints: string[] }).endpoints).toEqual(["rpc", "path"]);
  });

  test("POST invokes the operation in the address", async () => {
    const requestId = crypto.randomUUID();
    const res = await post("/ops/todos/get/v1", { args: { id }, ctx: { requestId } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ requestId, state: "complete", result: { id } });
  });

  test("POST accepts an op that agrees with the address, and rejects one that does not", async () => {
    expect((await post("/ops/todos/get/v1", { op: "todos.get:v1", args: { id } })).status).toBe(200);
    const res = await post("/ops/todos/get/v1", { op: "todos.delete:v1", args: { id } });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_REQUEST");
  });

  test("POST works for an async operation", async () => {
    const res = await post("/ops/todos/export/v1", { args: { format: "csv" } });
    expect(res.status).toBe(202);
    const { requestId } = await res.json();
    expect((await fetch(`${API_URL}/ops/${requestId}`)).status).toBe(200);
  });

  test("POST enforces scopes and unknown operations as /call does", async () => {
    const res = await send("/ops/todos/get/v1", { method: "POST", token: null, body: JSON.stringify({ args: { id } }) });
    expect(res.status).toBe(401);
    expect((await post("/ops/no/such/v1", { args: {} })).status).toBe(400);
  });

  test("POST never answers with an ETag or 304", async () => {
    const etag = (await send(url)).headers.get("etag")!;
    const res = await post("/ops/todos/get/v1", { args: { id } }, { "If-None-Match": etag });
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBeNull();
  });
});

describe("GET for read-only operations (REQ-GET)", () => {
  test("returns the result with caching headers", async () => {
    const res = await send(url);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: "complete", result: { id, title: "Path endpoint" } });
    expect(res.headers.get("cache-control")).toBe("private, max-age=60");
    expect(res.headers.get("vary")?.toLowerCase()).toContain("authorization");
    expect(res.headers.get("etag")).toMatch(/^W\/"sha256:[0-9a-f]{64}"$/);
  });

  test("the ETag stays the same until the result changes", async () => {
    const todo = await createTodo("Before");
    const etag = async () => (await send(`/ops/todos/get/v1/${todo}`)).headers.get("etag");
    const before = await etag();
    expect(await etag()).toBe(before);
    await callWithAuth("todos.update:v1", { id: todo, title: "After" }, { idempotencyKey: crypto.randomUUID() });
    expect(await etag()).not.toBe(before);
  });

  test("a matching If-None-Match returns 304 with the same headers", async () => {
    const etag = (await send(url)).headers.get("etag")!;
    for (const value of [etag, `"other", ${etag}`, etag.slice(2), "*"]) {
      const res = await send(url, { headers: { "If-None-Match": value } });
      expect(res.status).toBe(304);
      expect(await res.text()).toBe("");
      expect(res.headers.get("etag")).toBe(etag);
      expect(res.headers.get("cache-control")).toBe("private, max-age=60");
      expect(res.headers.get("vary")?.toLowerCase()).toContain("authorization");
    }
    expect((await send(url, { headers: { "If-None-Match": '"other"' } })).status).toBe(200);
  });

  test("If-None-Match does not get past authentication", async () => {
    const etag = (await send(url)).headers.get("etag")!;
    const res = await send(url, { token: null, headers: { "If-None-Match": etag } });
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe(NO_STORE);

    const token = generateToken("no-scopes");
    await registerToken(token, []);
    expect((await send(url, { token, headers: { "If-None-Match": etag } })).status).toBe(403);
  });

  test("HEAD returns the same headers and no body", async () => {
    const get = await send(url);
    const head = await send(url, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    for (const name of ["etag", "cache-control", "vary"]) {
      expect(head.headers.get(name)).toBe(get.headers.get(name));
    }
  });

  test("a domain error is not cached", async () => {
    const res = await send("/ops/todos/get/v1/missing");
    expect(res.status).toBe(200);
    expect((await res.json()).state).toBe("error");
    expect(res.headers.get("cache-control")).toBe(NO_STORE);
    expect(res.headers.get("etag")).toBeNull();
  });

  test("arguments are split before they are decoded, and decoded once", async () => {
    for (const [sent, received] of [["a%2Fb", "a/b"], ["%252F", "%2F"], ["a+b", "a+b"], ["%E2%82%AC", "€"], ["v2", "v2"]]) {
      const res = await send(`/ops/todos/get/v1/${sent}`);
      expect(res.status).toBe(200);
      expect((await res.json()).error.message).toContain(`'${received}'`);
    }
  });

  test.each([
    ["no argument", "/ops/todos/get/v1"],
    ["too many arguments", "/ops/todos/get/v1/a/b"],
    ["an empty argument", "/ops/todos/get/v1/"],
    ["a trailing slash", "/ops/todos/get/v1/a/"],
    ["invalid UTF-8", "/ops/todos/get/v1/%FF"],
    ["a query string", "/ops/todos/get/v1/a?b=c"],
    ["a dotted name", "/ops/todos.get/v1/a"],
    ["an empty name segment", "/ops/todos//get/v1/a"],
    ["an unknown operation", "/ops/no/such/v1/a"],
    ["arguments on a POST-only operation", "/ops/todos/delete/v1/a"],
  ])("rejects %s with 400", async (_name, path) => {
    const { status, head } = await rawGet(path);
    expect(status).toBe(400);
    expect(head).toContain("cache-control: no-store");
  });

  test("rejects malformed percent-encoding with 400", async () => {
    // Some HTTP servers do this before the application runs, so without no-store.
    // Caches do not store a 400 unless told to.
    expect((await rawGet("/ops/todos/get/v1/%zz")).status).toBe(400);
  });

  test("never runs the operation for a dot segment", async () => {
    // 404 where the HTTP server resolves the segment first, which makes it another address.
    for (const path of ["/ops/todos/get/v1/..", "/ops/todos/get/v1/%2E%2E", "/ops/todos/get/v1/%2e"]) {
      expect([400, 404]).toContain((await rawGet(path)).status);
    }
  });

  test("405 names the methods that work", async () => {
    const get = await send("/ops/todos/delete/v1");
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
    expect(get.headers.get("cache-control")).toBe(NO_STORE);

    const res = await post(url, {});
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, HEAD");

    expect((await post("/ops/todos/delete/v1/a", {})).status).toBe(400);
  });

  test("a removed operation returns 410", async () => {
    const res = await send("/ops/todos/search/v1");
    expect(res.status).toBe(410);
    expect(res.headers.get("cache-control")).toBe(NO_STORE);
  });

  test("polling and chunks still work", async () => {
    expect((await send("/ops/unknown-request")).status).toBe(404);
    expect((await send("/ops/unknown-request/chunks")).status).toBe(404);
  });
});
