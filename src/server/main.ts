/**
 * Start the archive app on 127.0.0.1: `[--port <n>] [--export <dir>]`.
 * With `--export`, that export is opened (and imported if needed) at startup.
 * Shared by scripts/serve.ts (UI from dist/web) and the single executable (UI embedded, see scripts/build-exe.ts).
 */
import { join } from "node:path";
import { REPO_ROOT } from "../lib/export-dir";
import { createApp, type StaticFiles } from "./app";
import { OpenError, Registry, workerImporter } from "./registry";

export function runServer(ui: { staticDir: string } | { staticFiles: StaticFiles }, argv = process.argv.slice(2)) {
  const arg = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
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
    fetch: createApp({ registry, ...ui }),
  });
  console.log(`ActiveCollab archive: http://127.0.0.1:${server.port}/`);
  return server;
}
