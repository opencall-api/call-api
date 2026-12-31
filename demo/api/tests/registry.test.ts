import { test, expect, describe, beforeAll, afterAll } from "bun:test";
import { startServer, stopServer } from "./helpers/server.ts";
import { getRegistry } from "./helpers/client.ts";

const BASE_URL = `http://localhost:${process.env.TEST_PORT || 9876}`;

beforeAll(async () => {
  await startServer();
});

afterAll(async () => {
  await stopServer();
});

describe("GET /.well-known/ops", () => {
  test("returns 200 with Content-Type: application/json", async () => {
    const res = await getRegistry();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/json");
  });

  test("response body includes callVersion as '2026-12-28'", async () => {
    const res = await getRegistry();
    expect(res.body.callVersion).toBe("2026-12-28");
  });

  test("operations array contains at least 9 entries", async () => {
    const res = await getRegistry();
    const ops = res.body.operations as unknown[];
    expect(Array.isArray(ops)).toBe(true);
    expect(ops.length).toBeGreaterThanOrEqual(9);
  });

  test("all sync operation names are present", async () => {
    const res = await getRegistry();
    const ops = res.body.operations as Array<{ op: string }>;
    const opNames = ops.map((o) => o.op);

    const expectedSync = [
      "catalog.list:v1",
      "catalog.listLegacy:v1",
      "catalog.summary:v1",
      "item.get:v1",
      "item.getMedia:v1",
      "item.reserve:v1",
      "item.return:v1",
      "patron.get:v1",
      "patron.history:v1",
      "patron.fines:v1",
    ];

    for (const expected of expectedSync) {
      expect(opNames).toContain(expected);
    }
  });

  test("registry top-level includes schemaHash and endpoints", async () => {
    const res = await getRegistry();
    const body = res.body as Record<string, unknown>;
    expect(body).toHaveProperty("schemaHash");
    expect((body.schemaHash as string)).toMatch(/^sha256:/);
    expect(body).toHaveProperty("endpoints");
    expect(Array.isArray(body.endpoints)).toBe(true);
  });

  test("each entry has required fields", async () => {
    const res = await getRegistry();
    const ops = res.body.operations as Array<Record<string, unknown>>;

    const universalFields = ["op", "argsSchema", "resultSchema", "sideEffecting", "executionModel", "authScopes"];

    for (const entry of ops) {
      for (const field of universalFields) {
        expect(entry).toHaveProperty(field);
      }
    }

    // Sync operations must carry a structured sync policy
    const syncOps = ops.filter((e) => e.executionModel === "sync");
    for (const entry of syncOps) {
      const sync = entry.sync as Record<string, unknown> | undefined;
      expect(sync).toBeDefined();
      expect(typeof sync!.maxMs).toBe("number");
      expect(sync!.maxMs).toBeGreaterThan(0);
    }
  });

  test("argsSchema and resultSchema have $schema or type property (valid JSON Schema)", async () => {
    const res = await getRegistry();
    const ops = res.body.operations as Array<{
      op: string;
      argsSchema: Record<string, unknown>;
      resultSchema: Record<string, unknown>;
    }>;

    for (const entry of ops) {
      const argsHasSchema = "$schema" in entry.argsSchema || "type" in entry.argsSchema;
      expect(argsHasSchema).toBe(true);

      const resultHasSchema = "$schema" in entry.resultSchema || "type" in entry.resultSchema;
      expect(resultHasSchema).toBe(true);
    }
  });

  test("catalog.listLegacy:v1 has deprecated: true, sunset, and replacement", async () => {
    const res = await getRegistry();
    const ops = res.body.operations as Array<{
      op: string;
      deprecated?: boolean;
      sunset?: string;
      replacement?: string;
    }>;

    const legacy = ops.find((o) => o.op === "catalog.listLegacy:v1");
    expect(legacy).toBeDefined();
    expect(legacy!.deprecated).toBe(true);
    expect(legacy!.sunset).toBe("2026-06-01");
    expect(legacy!.replacement).toBe("catalog.list:v1");
  });

  test("response includes ETag and Cache-Control headers", async () => {
    const res = await getRegistry();
    expect(res.headers.get("ETag")).toBeDefined();
    expect(res.headers.get("ETag")).not.toBe("");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=3600");
  });

  test("conditional request with matching If-None-Match returns 304", async () => {
    // First, get the ETag
    const firstRes = await getRegistry();
    const etag = firstRes.headers.get("ETag")!;
    expect(etag).toBeDefined();

    // Second request with If-None-Match
    const res = await fetch(`${BASE_URL}/.well-known/ops`, {
      headers: { "If-None-Match": etag },
    });

    expect(res.status).toBe(304);
  });
});
