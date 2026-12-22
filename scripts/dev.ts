/**
 * `bun run dev`: API server (with --watch) on 127.0.0.1:4318 plus the Vite dev server on 127.0.0.1:5173.
 * Open http://127.0.0.1:5173/. Vite proxies /api to the API server.
 */
const api = Bun.spawn(["bun", "--watch", "scripts/serve.ts", ...process.argv.slice(2)], { stdio: ["inherit", "inherit", "inherit"] });
const web = Bun.spawn(["bun", "x", "--bun", "vite"], { stdio: ["inherit", "inherit", "inherit"] });
const stop = () => {
  api.kill();
  web.kill();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
await Promise.race([api.exited, web.exited]);
stop();
