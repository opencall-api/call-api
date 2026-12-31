import { z } from "zod/v4";
import type { OperationResult } from "../call/dispatcher.ts";
import type { Database } from "bun:sqlite";
import { countByType } from "../services/catalog.ts";

/**
 * Count the catalog's titles by type. The answer is the same for everyone, so a
 * CDN may keep it, and GET needs no credentials.
 *
 * @op catalog.summary:v1
 * @execution sync
 * @timeout 5000
 * @cache public
 * @cacheTtl 60
 * @get
 */

export const args = z.object({});

export const result = z.object({
  total: z.number(),
  byType: z.record(z.string(), z.number()),
});

export async function handler(
  _input: unknown,
  _ctx: unknown,
  db: Database
): Promise<OperationResult> {
  const byType = countByType(db);
  const total = Object.values(byType).reduce((sum, count) => sum + count, 0);
  return { state: "complete", result: { total, byType } };
}
