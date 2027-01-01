# Contributing to Metsänilo

Human and AI-assisted changes follow the same process: [docs/engineering/workflow.md](docs/engineering/workflow.md). The rules every change must respect are in [AGENTS.md](AGENTS.md).

The short version:

1. Branch from an up-to-date `main`: `<feature|bugfix|chore>/<issue>-<short-slug>`.
2. Keep one concern per branch; separate renames from behavior changes.
3. Verify before review:

   ```bash
   npm run verify:quick                    # every change
   npm run verify                          # behavior changes, instead of verify:quick
   npm run verify:release -- origin/main   # schema, migrations, operator scripts
   ```

   Optional pre-push hook: `git config core.hooksPath .githooks` (runs `verify:changed`).
4. Open a PR titled `<type>(<area>): <summary>` ([Conventional Commits](https://www.conventionalcommits.org/)), fill in the template, link the issue with `Closes #N`.
5. CI (`verify`) must pass: `npm run verify:github` waits for it and prints only the errors. The owner squash-merges.
6. Merging does not deploy. Production releases follow [docs/engineering/release.md](docs/engineering/release.md) and need the owner's approval.

Never commit `.env*` files (except `.env.example`), local databases, build output, credentials, customer data, or private notes.
