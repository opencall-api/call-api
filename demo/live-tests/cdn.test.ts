/**
 * Checks the published API behind its CDN. Run it after a deploy:
 *
 *   bun test demo/live-tests
 *
 * It takes just over a minute, because one test waits for a stored answer to expire.
 */
import { describe, expect, test } from "bun:test";

const API_URL = process.env.API_URL || "https://api.opencall-api.com";
const SUMMARY = `${API_URL}/ops/catalog/summary/v1`;
const TTL = 60;

async function get(url: string, headers: Record<string, string> = {}) {
  const res = await fetch(url, { headers });
  const text = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    cdn: res.headers.get("CF-Cache-Status"),
    requestId: text ? (JSON.parse(text).requestId as string) : undefined,
  };
}

/** Cloudflare keeps a copy per Origin, so a new one starts with nothing stored. */
function newSite(): Record<string, string> {
  return { Origin: `https://${crypto.randomUUID()}.example` };
}

async function signIn(): Promise<string> {
  const res = await fetch(`${API_URL}/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  return ((await res.json()) as { token: string }).token;
}

describe("a public operation", () => {
  test("is answered from the CDN's store, then checked with the API when it expires", async () => {
    const site = newSite();
    const first = await get(SUMMARY, site);
    expect(first.cdn).toBe("MISS");

    const stored = await get(SUMMARY, site);
    expect(stored.cdn).toBe("HIT");
    expect(stored.requestId).toBe(first.requestId!);
    expect(stored.headers.get("Cache-Control")).toBe(`public, max-age=${TTL}`);
    expect(stored.headers.get("Access-Control-Allow-Origin")).toBe("*");

    // The API answers 304 to the CDN's ETag, so the stored answer stays in use.
    await Bun.sleep((TTL + 2) * 1000);
    const checked = await get(SUMMARY, site);
    expect(checked.cdn).toBe("REVALIDATED");
    expect(checked.requestId).toBe(first.requestId!);
    expect((await get(SUMMARY, site)).cdn).toBe("HIT");
  }, 90_000);

  test("gives callers with and without a token the same stored answer", async () => {
    const site = newSite();
    const token = await signIn();
    const first = await get(SUMMARY, { ...site, Authorization: `Bearer ${token}` });
    const second = await get(SUMMARY, site);
    expect(second.cdn).toBe("HIT");
    expect(second.requestId).toBe(first.requestId!);
  });

  test("answers 304 from the CDN when the caller has the result", async () => {
    const site = newSite();
    const etag = (await get(SUMMARY, site)).headers.get("ETag")!;
    const res = await get(SUMMARY, { ...site, "If-None-Match": etag });
    expect(res.status).toBe(304);
    expect(res.cdn).toBe("HIT");
  });
});

describe("everything else under /ops/ stays out of the CDN", () => {
  test("private results", async () => {
    const token = await signIn();
    const auth = { Authorization: `Bearer ${token}` };
    const list = await fetch(`${API_URL}/call`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ op: "catalog.list:v1", args: { limit: 1 } }),
    });
    const id = ((await list.json()) as any).result.items[0].id as string;
    expect(id).toBeString();
    const url = `${API_URL}/ops/item/get/v1/${id}`;

    const first = await get(url, auth);
    const second = await get(url, auth);
    expect(first.status).toBe(200);
    expect(second.requestId).not.toBe(first.requestId!);
    expect(second.cdn).not.toBe("HIT");
    expect((await get(url)).status).toBe(401);
  });

  test("errors and polling", async () => {
    for (const path of ["/ops/catalog/summary/v1/extra", "/ops/item/reserve/v1", "/ops/unknown"]) {
      await get(API_URL + path);
      expect((await get(API_URL + path)).cdn).not.toBe("HIT");
    }
  });
});
