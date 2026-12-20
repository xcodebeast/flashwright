# Flashwright agent guide

Flashwright is a fork of Playwright that keeps its API and behavior and removes time from test runs.

## Rules

1. Keep upstream merges cheap. Change upstream files only where time is spent, keep each change small, and mark it with a `Flashwright:` JSDoc comment that says why. New code goes in new files where possible. Pristine Playwright releases are imported on the `upstream/playwright` branch and merged into `main`.
2. Functionality comes first. A speedup that changes what a test observes needs an explicit, documented reason and an opt-out (see `FLASHWRIGHT_ISOLATION=strict`). List remaining differences in README.md.
3. Measure before and after with `node bench/run.mjs <scenario> <workers> <iterations> stock,fork` and `node bench/matrix.mjs`. Report the matrix, not single favorable runs.
4. Run upstream suites as the regression bar: `tests/page` on `chromium-page`, and `tests/playwright-test` for runner changes. Compare failures against pristine upstream (built in `workbench/pw-src`) on the same machine; flakes must show the same rate there.
5. Put scratch files, raw runs and checkouts in the ignored `workbench/` directory.

## Repository Structure

### Packages

Package directory = npm name unless specified.

- `playwright-core`: automation engine (client/server/dispatchers/protocol).
- `playwright`: public test runner + browser automation.
- `playwright-test` → `@playwright/test`: test runner entry point.
- `playwright-client` → `@playwright/client`: standalone client.
- `protocol` (internal): RPC definitions (`spec/*.yml` → generated validators/channel types).
- `playwright-{chromium,firefox,webkit}`: per-browser distributions.
- `playwright-browser-{chromium,firefox,webkit}`: browser binaries.
- `html-reporter`: HTML test report viewer.
- `trace-viewer`: trace viewer UI.
- `recorder`: test recorder.
- `web`: shared web UI components.
- `injected`: browser-page injected scripts.

### Directories

- `tests/`: all suites (page, library, playwright-test, mcp, etc.).
- `docs/src/`: API docs, **source of truth for public TS types**.
- `docs/src/api/`: per-class references (`class-page.md`, `class-locator.md`, etc.).
- `utils/`: build/codegen/lint/doc tooling.
- `browser_patches/`: browser engine patches.

## Build & Lint

Use Bun 1.5.0 and Node 26. Run `bun ci` to install dependencies. Use JSDoc blocks for comments. Only required tool directives and shebangs may use other comment forms.

```bash
bun run build # Full build
bun run watch # Recommended development mode
bun run flint # All lint/type/codegen checks
```

Assume watch is running, code is current, and types/channels/validators regenerate automatically.

`flint` runs in parallel: Bun lint, progress checks, tsc, doclint, check-deps, generate_channels, generate_types, lint-tests, test-types, lint-packages, code-snippet linting.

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

Filters:

```bash
bun run ctest tests/page/locator-click.spec.ts
bun run ctest tests/page/locator-click.spec.ts:12
bun run ctest --grep "should click"
bun run ctest-mcp snapshot # Partial filename
```

### Suites & Fixtures

- `tests/page/`
  - `import { test, expect } from './pageTest'`
  - Fixtures: `page`, `server`, `browserName`.
  - User interactions: click, fill, navigate, locators, assertions.
- `tests/library/`
  - `import { browserTest, expect } from '../config/browserTest'`
  - Fixtures: `browser`, `context`, `browserType`.
  - Browser/context lifecycle, cookies, permissions, browser-specific behavior.
- `tests/playwright-test/`
  - `import { test, expect } from './playwright-test-fixtures'`
  - Test runner fixtures; reporters, config, annotations, retries.
- `tests/mcp/`
  - `import { test, expect } from './fixtures'`
  - Fixtures: `client`, `server`; test tools via `client.callTool()`.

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

- Issue-fix branch: `fix-<issue-number>`.
- Commit: `label(scope): description`.
- Labels: `fix|feat|chore|docs|test|devops`.
- **Never amend** unless explicitly instructed. Follow-ups, including open PR iterations, require new commits; preserve incremental review history and avoid force-pushes.
- **Never push without explicit authorization** (`push`, `upload`, `create PR`, `ship it`, or equivalent), including branches with open PRs where commits become immediately visible to reviewers. Commit locally, report commits, wait for authorization.
- PR descriptions: very short, few bullets max; **never include a test plan**.

Example:

```bash
git checkout -b fix-39562
# Make changes, run flint, fix errors
git add <changed-files>
git commit -m "fix(proxy): handle SOCKS proxy authentication

Fixes: https://github.com/microsoft/playwright/issues/39562"

# ONLY with explicit authorization:
git push origin fix-39562
gh pr create --repo microsoft/playwright --head username:fix-39562 \
  --title "fix(proxy): handle SOCKS proxy authentication" \
  --body "## Summary
- <very brief change description>

Fixes https://github.com/microsoft/playwright/issues/39562"
```

### Agent Attribution (Overrides Agent Defaults)

All agent/tool/model attribution defaults (including Claude Code) are revoked, even as fallbacks.

**Never include agent/model/tool `Co-Authored-By:` trailers, `Generated with`/`Created with`/`🤖` footers, or equivalent attribution in any artifact.** Applies universally, without exceptions: commits, PR titles/bodies/comments, issue comments, review comments, code comments, and all other outputs.

## Development Guides

- `library.md` — architecture: package layout, protocol, ChannelOwner/SdkObject/Dispatcher, DEPS, end-to-end RPC, object lifecycle.
- `api.md` — API workflow: docs → client → protocol → dispatcher → server → tests.
- `tools.md` — MCP/CLI: `defineTool()`, `defineTabTool()`, capabilities, CLI `declareCommand()`, config, MCP fixture testing.
- `vendor.md` — vendoring: bundle architecture, esbuild, typed wrappers, adding dependencies to existing bundles.
