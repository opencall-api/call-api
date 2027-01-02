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

/** An answer from the CDN's store with at least `seconds` left. */
async function stored(seconds: number) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const res = await get(SUMMARY);
    if (res.cdn === "HIT") {
      const left = TTL - Number(res.headers.get("Age") ?? 0);
      if (left >= seconds) return res;
      await Bun.sleep((left + 1) * 1000);
    } else {
      await Bun.sleep(500);
    }
  }
  throw new Error("The CDN never answered from its store. Is the cache rule in place?");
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
  test("is answered by the CDN, with the operation's own lifetime", async () => {
    const first = await stored(10);
    const second = await get(SUMMARY);
    expect(second.cdn).toBe("HIT");
    expect(second.requestId).toBe(first.requestId!);
    expect(second.headers.get("Cache-Control")).toBe(`public, max-age=${TTL}`);
  }, 90_000);

  test("gives every caller and every site the same stored answer", async () => {
    const token = await signIn();
    const first = await stored(10);
    for (const headers of [
      { Authorization: `Bearer ${token}` },
      { Origin: "https://demo.opencall-api.com" },
      { Origin: "https://example.com" },
    ] as Record<string, string>[]) {
      const res = await get(SUMMARY, headers);
      expect(res.cdn).toBe("HIT");
      expect(res.requestId).toBe(first.requestId!);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    }
  }, 90_000);

  test("answers 304 from the CDN when the caller has the result", async () => {
    const etag = (await stored(10)).headers.get("ETag")!;
    const res = await get(SUMMARY, { "If-None-Match": etag });
    expect(res.status).toBe(304);
    expect(res.cdn).toBe("HIT");
  }, 90_000);

  test("is fetched again once its lifetime is over", async () => {
    const first = await stored(1);
    await Bun.sleep((TTL - Number(first.headers.get("Age") ?? 0) + 2) * 1000);
    const next = await get(SUMMARY);
    expect(next.requestId).not.toBe(first.requestId!);
  }, 120_000);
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
