# Flashwright agent guide

Flashwright is a fork of Playwright that keeps its API and behavior and removes time from test runs.

## Rules

1. Keep upstream merges cheap. Change upstream files only where time is spent, keep each change small, and mark it with a `Flashwright:` JSDoc comment that says why. New code goes in new files where possible. Pristine Playwright releases are imported on the `upstream/playwright` branch and merged into `main`.
2. Functionality comes first. A speedup that changes what a test observes needs an explicit, documented reason and an opt-out (see `FLASHWRIGHT_ISOLATION=strict`). List remaining differences in README.md.
3. Measure before and after with `node bench/run.mjs <scenario> <workers> <iterations> stock,fork` and `node bench/matrix.mjs`. Report the matrix, not single favorable runs.
4. Run upstream suites as the regression bar: `tests/page` on `chromium-page`, and `tests/playwright-test` for runner changes. Compare failures against pristine upstream (built in `workbench/pw-src`) on the same machine; flakes must show the same rate there.
5. Put scratch files, raw runs and checkouts in the ignored `workbench/` directory.

`docs/src/` is the source of truth for public TS types.

## Build & Lint

Use Bun 1.5.0 and Node 26. Run `bun ci` to install dependencies. Use JSDoc blocks for comments. Only required tool directives and shebangs may use other comment forms.

```bash
bun run build # Full build
bun run watch # Recommended development mode
bun run flint # All lint/type/codegen checks
```

Build before testing unless `bun run watch` is running; it regenerates types, channels and validators.

**Always run `bun run flint` and fix errors before committing. Never run `tsc --noEmit` or individual lint commands separately.**

## Testing

Commands (project = `chromium|firefox|webkit`):

```bash
bun run ctest <filter> # Chromium library; preferred during development
bun run test <filter> --project=<project> # Library, all/per-project
bun run ttest <filter> # Test runner
bun run ctest-mcp <filter> # Chromium MCP
bun run test-mcp <filter> --project=<project> # MCP, per-project
```

The library, page and MCP suites run in Chromium. `PWTEST_CHANNEL=flashwright-browser bun run ctest <filter>` runs them in Flashwright Browser and skips what `tests/config/flashwrightBrowserFailures.txt` lists (`PWTEST_KNOWN_FAILURES=run` runs that too). The test runner suite uses what users get: Flashwright Browser where it's installed.

Placement: needs `browser`/`browserType`/`context` → library; only needs `page` + `server` → page.

## Import Boundaries (DEPS)

52+ `DEPS.list` files enforce imports via `flint`.

- Client ↔ server imports **forbidden**; communicate exclusively through protocol.
- Creating/moving files: update relevant `DEPS.list` with allowed imports.
- `"strict"` files may import only explicitly listed dependencies.

## Coding Conventions

Exported class methods:

- `private _method()`: class-only.
- `_method()` (non-private): same-file access only.
- `method()`: cross-file access.

Non-exported classes: no naming convention (internal implementation).

## Git & PR Rules

- Commit: `label(scope): description`.
- Labels: `fix|feat|chore|docs|test|devops`.
- **Never amend** unless explicitly instructed. Follow-ups, including open PR iterations, require new commits; preserve incremental review history and avoid force-pushes.
- **Never push without explicit authorization** (`push`, `upload`, `create PR`, `ship it`, or equivalent), including branches with open PRs where commits become immediately visible to reviewers. Commit locally, report commits, wait for authorization.
- PR descriptions: very short, few bullets max; **never include a test plan**.
- Never add agent, model or tool attribution (`Co-Authored-By`, `Generated with`, 🤖) to commits, PRs, issues or code.

## Development Guides

In `.claude/skills/playwright-dev/`:

- `library.md` — architecture: package layout, protocol, ChannelOwner/SdkObject/Dispatcher, DEPS, end-to-end RPC, object lifecycle.
- `api.md` — API workflow: docs → client → protocol → dispatcher → server → tests.
- `tools.md` — MCP/CLI: `defineTool()`, `defineTabTool()`, capabilities, CLI `declareCommand()`, config, MCP fixture testing.
- `vendor.md` — vendoring: bundle architecture, esbuild, typed wrappers, adding dependencies to existing bundles.
