# 91-publishable-godot-cli worklog

On branch 91-publishable-godot-cli, from master e714c69. Prior art: #60 (blender-cli, PR #70).

## Design

- Build: `bun build --target bun --splitting --root src` from a build.ts that reads src/entry-point.ts's list, so the CLI, extension.ts, staged-definitions.ts, the bundled extensions and every worker share chunks. Splitting is required: a project extension and a bundled extension (godot-cli/merge) load by path at run time and must reach the CLI's own registry module, which only a shared chunk gives.
- A worker entry must not be imported as a value by other src modules: with splitting its `import.meta.main` block would land in a shared chunk (never main) and, without splitting, in cli.js (always main). workers/scenario.ts was imported by scenario/iteration.ts for launchWork; launchWork moves out.
- toolRoot: the nearest folder above the running module holding a package.json (src/** in the workspace, dist/** installed), not `import.meta.dirname/../..`, which a bundle breaks.
- Extensions: node_modules/godot-cli in a project becomes a shim (package.json + index.ts re-exporting the running tool's extension entry by absolute path) in both staged and unstaged loads, replacing the symlink to toolRoot: the package's own exports can't name src/ in the workspace and dist/ installed at once.
