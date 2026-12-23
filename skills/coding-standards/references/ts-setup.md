# TypeScript repo setup

The toolchain for a new TypeScript repo, and the target when changing an existing one's tooling: a Bun workspace whose configs ship in this skill's `assets/ts/`. Copy `root/` to the repo's root and `package/` into each `packages/<name>`, then name the packages. The configs hold every setting, and the project tunes them there; below is only what they cannot say.

**Bun**: runtime, package manager and workspace. Installs are isolated, so each `package.json` lists every package its own files import, the root's included. Start a tool's bin with `bun --bun` (`bun --bun vitest run`): its Node shebang otherwise starts Node, which has no `Bun` API.

**TypeScript 7**: the native compiler, used only to check (`tsc --noEmit`), since Bun runs `.ts` as written. It has no stable JavaScript API, so a tool built on the old one (typescript-eslint, ts-morph) cannot run beside it; type-aware lint is `oxlint-tsgolint`'s.

**oxlint**: one config, at the root: a nested one that sets `options` fails to parse.

**oxfmt**: formats Markdown, JSON and YAML as well, so a generated file of those kinds goes in its `ignorePatterns`. A pre-commit hook runs `bun run fmt`.

**Turborepo**: `check` runs `fmt` and `lint` over the repo and `typecheck` and `test` per package, side by side and from cache, so a package the change leaves alone is not rerun. A root file a package's task reads joins `globalDependencies`, or the cache answers green from before its edit. A task sees only the environment variables `turbo.json` names (`env`, `globalEnv`).

**Vitest**: each package's config re-exports the root's, which owns the time budget and the coverage rule. Coverage counts the test process alone, so code under test runs in it, not in a child.

**Fallow**: runs after turbo, as it reads every package's coverage, merged by `scripts/merge-coverage.ts`. A file loaded by a computed path goes in `dynamicallyLoaded`. With a second package, add `boundaries` zones and a `rulePacks` `banned-import` of each package's `src`, so packages meet only through their `exports`.
