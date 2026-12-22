/** Worker that runs one import (zip check, validate, import, count check). Posts `{ ok }` only, no values. */
import { importExport } from "../import/import";

declare const self: Worker;

self.onmessage = (e: MessageEvent<{ exportDir: string; dbPath: string }>) => {
  let ok = false;
  try {
    ok = importExport(e.data.exportDir, { dbPath: e.data.dbPath }).check.ok;
  } catch {
    ok = false;
  }
  postMessage({ ok });
};
