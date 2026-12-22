/**
 * `bun run serve [--port <n>] [--export <dir>]`: start the local archive app on 127.0.0.1.
 * With `--export`, that export is opened (and imported if needed) at startup.
 * Serves the built UI from dist/web (`bun run app` builds it first).
 */
import { join } from "node:path";
import { REPO_ROOT } from "../src/lib/export-dir";
import { runServer } from "../src/server/main";

runServer({ staticDir: join(REPO_ROOT, "dist/web") });
