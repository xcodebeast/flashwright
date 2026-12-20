# Contributing

Flashwright is Playwright with less waiting. Contributions that make test runs faster without changing what tests observe are the most welcome, along with reports of anything that behaves differently from Playwright.

## Build and test

Use Bun 1.5.0 for the workspace and Node 26 for the build and test tools. The release workflow still uses npm to publish the packages.

```bash
bun ci
bun run build             # or `bun run watch` while you work
bun run playwright install --with-deps chromium firefox webkit
bun run ctest tests/page  # Playwright's page tests on Chromium
bun run ttest <filter>    # test runner tests
bun run flint             # lint, types and docs, before you commit
```

Run `bun run format` to format TypeScript and TSX in packages and tests. Bun lint reads the flat configuration in `eslint.config.mjs`. It runs the built-in rules and two local rules for documentation and copyright. The separate progress check uses TypeScript to verify cancellation in server calls.

Write comments as JSDoc blocks on their own lines. Preserve required directives and JSDoc type casts. Prefix intentionally unused callback parameters with `_`. Use `void` only when a promise is deliberately left unawaited.

[AGENTS.md](AGENTS.md) describes the codebase, which is Playwright's: packages, the client/server protocol, and where tests go.

## How Flashwright changes Playwright

- **Keep upstream merges cheap.** Change Playwright's files only where time is spent, keep each change small, and mark it with a `Flashwright:` JSDoc block that says why. Put new code in new files where you can.
- **Behavior first.** A speedup that changes what a test observes needs a documented reason and a way to opt out, and goes in the README's "Differences from Playwright".
- **Measure.** Compare before and after with `node bench/run.mjs <scenario> <workers> <iterations> stock,fork` and `node bench/matrix.mjs`; [bench/README.md](bench/README.md) explains the setup. Report medians, not single runs.
- **Playwright's suites are the regression bar.** Run them before and after; a test that fails with your change must fail the same way, at the same rate, with stock Playwright.

## Pull requests

- One change per pull request, with the numbers that justify it.
- Semantic commit messages: `perf(test): …`, `fix(server): …`, `docs(readme): …`.
- Bugs that also happen with stock Playwright belong [upstream](https://github.com/microsoft/playwright/issues).

## Releasing

Maintainers publish the next version with the Release workflow, from the Actions tab or with:

```bash
gh workflow run release.yml                    # resume or publish the next version
gh workflow run release.yml -f version=<v>     # require the expected version
```

It runs `bun run release --ci` on `main`, which publishes with npm trusted publishing: each package's trusted publisher on npmjs.com names this repository and `release.yml` and allows `npm publish`, so no token is stored and nothing waits for approval. After publishing, the workflow installs the packages from npm and runs the TodoMVC suite.

To release from a machine instead, from a clean, pushed `main`, logged in to npm (with `npm login`, or an `NPM_TOKEN` in the environment or in `.env`):

```bash
bun run release --dry-run   # everything except the publish
bun run release             # asks before publishing
```

The script picks the next version (`<Playwright version>-flashwright.<n>`), builds from scratch, packs `flashwright-core`, `flashwright` and `flashwright-test`, runs the TodoMVC suite against the packed tarballs, publishes them in dependency order and pushes a `v<version>` tag. Each package is staged on npm and then approved: npm prints a link to approve it in the browser, so run the release in a terminal. If a link expires, the script offers a new one; after a failed publish, run it again and it continues where it stopped.

Retry from the same commit if publishing stops. A partial npm version takes priority over starting a new one. The release script verifies already published packages against the commit and SHA-512 digests in `workbench/npm/tarballs.json`, then publishes only missing packages. If all three already exist, it can finish the tag and GitHub Release. A retry stops on registry errors, a conflicting tag or a different build. Keep the original checkout and build inputs available until the registry check passes. The final consumer test checks the exact version, commit, URL and integrity of all three packages.

By contributing, you agree that your contributions are licensed under the Apache License 2.0, like the rest of the project.
