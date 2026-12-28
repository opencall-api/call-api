import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Address of a file in public/, with a hash of its contents. The CDN and
 * browsers keep these files for hours, so a changed file needs a new address.
 */
function assetUrl(name: string): string {
  const contents = readFileSync(join(import.meta.dir, "..", "public", name));
  return `/${name}?v=${Bun.hash(contents).toString(36)}`;
}

export const APP_JS = assetUrl("app.js");
export const APP_CSS = assetUrl("app.css");
