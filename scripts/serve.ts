/**
 * `bun run serve [--port <n>] [--export <dir>]`: start the local archive app on 127.0.0.1.
 * With `--export`, that export is opened (and imported if needed) at startup.
 * Serves the built UI from dist/web (`bun run app` builds it first).
 */
import { join } from "node:path";
import { REPO_ROOT } from "../src/lib/export-dir";
import { createApp } from "../src/server/app";
import { OpenError, Registry, workerImporter } from "../src/server/registry";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const port = Number(arg("--port") ?? process.env.PORT ?? 4318);
const registry = new Registry(join(REPO_ROOT, "data/build"), workerImporter);
const exportArg = arg("--export");
if (exportArg) {
  try {
    const info = registry.open(exportArg);
    console.log(`export ${info.key}: ${info.status}`);
  } catch (e) {
    console.error(e instanceof OpenError ? `not a complete export directory (missing: ${e.missing.join(", ")})` : "could not open the export");
    process.exit(1);
  }
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  fetch: createApp({ registry, staticDir: join(REPO_ROOT, "dist/web") }),
});
console.log(`ActiveCollab archive: http://127.0.0.1:${server.port}/`);
