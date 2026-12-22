# activecollab-account-export-tools

A local, read-only, offline browser for a full ActiveCollab account export, kept as a long-term archive.

```sh
bun install
git config core.hooksPath .githooks
bun run app            # build the UI and open http://127.0.0.1:4318/, then pick an export folder
```

To try it without real data, run `bun run sample` and open the `sample-export/` folder in the app.

- [docs/app.md](docs/app.md): the app (running, URLs, security)
- [docs/database.md](docs/database.md): the archive database built by `bun run import`
- [docs/export-format.md](docs/export-format.md): what an ActiveCollab account export contains
- [CLAUDE.md](CLAUDE.md): privacy rules and all commands
