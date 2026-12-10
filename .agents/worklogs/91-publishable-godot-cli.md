# 91-publishable-godot-cli worklog

On branch 91-publishable-godot-cli, from master e714c69. Prior art: #60 (blender-cli, PR #70).

## Design

- Build: `bun build --target bun --splitting --root src` from a build.ts that reads src/entry-point.ts's list, so the CLI, extension.ts, staged-definitions.ts, the bundled extensions and every worker share chunks. Splitting is required: a project extension and a bundled extension (godot-cli/merge) load by path at run time and must reach the CLI's own registry module, which only a shared chunk gives.
- A worker entry must not be imported as a value by other src modules: with splitting its `import.meta.main` block would land in a shared chunk (never main) and, without splitting, in cli.js (always main). workers/scenario.ts was imported by scenario/iteration.ts for launchWork; launchWork moves out.
- toolRoot: the nearest folder above the running module holding a package.json (src/** in the workspace, dist/** installed), not `import.meta.dirname/../..`, which a bundle breaks.
- Extensions: node_modules/godot-cli in a project becomes a shim (package.json + index.ts re-exporting the running tool's extension entry by absolute path) in both staged and unstaged loads, replacing the symlink to toolRoot: the package's own exports can't name src/ in the workspace and dist/ installed at once.

## Progress

- Decision: the package becomes `@benfeather/godot-cli` 0.0.0 (was private `godot-cli` 1.0.0), so the root `gdscript` script filters the new name (root package.json, outside the owned files, as #60 did for blender).
- Decision: dependencies keep only what runs as files from node_modules (`@npgamedev/godot-mcp-server`, spawned and imported by path; `oxfmt`, a native bin). The rest, engine-runtime included, are bundled, so they move to devDependencies.
- Decision: `files` lists gd/_.gd, gd/_.gd.uid, gd/.gdignore, gd/mcp_extension and project.schema.json, so gd/tests never ships.
- Decision: release.yml's PR trigger adds `packages/*/package.json`, so a PR that changes a package's published shape dry-runs the publish.
- Decision: bundled extensions are the `extensions/<name>/index` entries in entryPoints; UNKNOWN_EXTENSION now names the shipped ones rather than a folder.
- Known gap (for the orchestrator): installed from npm, dist/ has no .d.ts, so a project's extension type-checks only against the workspace source. Ticket asks nothing of types; a follow-up would emit bundled declarations.
- Evidence: tarball test 6/6 in ~1.3 s (bin is dist/cli.js, every entry in dist/, doctor ok, gd/ and schema match the repo and `mcp addon --extension-only` installs from them, project extension + godot-cli/merge load, job through dist/workers/job.js passes, each worker entry runs its own main block). Red checks: splitting off fails the extension and job tests; re-importing workers/scenario.ts from iteration.ts fails the worker test.

- Gate: fmt, lint, typecheck, python, gdscript (in `nix shell nixpkgs#gdtoolkit_4`), skills, release, land-test, hooks pass. `scripts/pack-release.sh 0.0.0-dry-run .tmp/release` packs and tarball-tests all three public packages; `npm publish <tgz> --access public --tag next --dry-run` succeeds for each (only the logged-out warning). fallow `--base $(git merge-base HEAD origin/master)` passes once godot-cli's coverage is written (`--coverage.reportOnFailure`): without it, merge-child.ts's `decoded` breaches CRAP on estimated coverage.
- test: 11 godot-cli failures, the same 11 on base e714c69 (#108: engine-claims, memory-claims, gut-shards x5, scenarios slot test, editor x3). The first run also failed tests/tarball.test.ts, which the unit config now excludes (as blender-cli's does).

Done: #91's criteria, bar #108's tests. Next: the orchestrator lands it. Tried and failed: none.
