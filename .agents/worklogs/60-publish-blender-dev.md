# 60-publish-blender-dev worklog

On branch 60-publish-blender-dev, from master ac4bc95. #68 runs in parallel (engine-runtime rename, jsdoc, tests, lint overrides); this branch keeps to the build, entry points, package fields and the tarball test.

- Decision: workers start through `src/entry-point.ts`'s `entryPointPath(name)`: `<dirname>/<name><extname(import.meta.filename)>`, so source runs `src/worker.ts` and the bundle `dist/worker.js` (bun keeps `import.meta.*` live in the bundle). `import.meta.path` was tried first: it is Bun-only and undefined under vitest's module runner, which broke jobs/gui/cli tests.
- Decision: engine-runtime moved to devDependencies, since it is bundled; a `dependencies` entry would pack as `engine-runtime@0.0.0`, which npm can't install. fallow's dev-dependencies-in-production does not fire (as for evals' zod). Merge with #68: its rename touches the same devDependencies line.
- Decision: `files` ships `python/**/*.py`, not `python/`, so a dev machine's `__pycache__` never packs.
- Decision: the tarball test drives the installed command against tests/fake.ts's fake Blender (doctor, `job start`/`job wait`, `gui`/`gui stop`), so it passes the same on macOS, Linux CI and the release runner, none of which has Blender.
- Root `python` script now filters `@benfeather/blender-dev`.
- Evidence: tarball test 4/4 in ~1.3 s; red check: with `.ts` hard-coded in entry-point.ts, the job and GUI tests fail (2/4). `scripts/pack-release.sh 0.0.0-dry-run .tmp/release` packs both packages and passes both tarball tests; `npm publish <tgz> --access public --tag next --dry-run` succeeds with no warnings. `bun run check` exit 0.

Done: build, entry points, package fields, tarball test, README. Next: Linux CI run on the PR, then the orchestrator lands it. Tried and failed: import.meta.path (above).
