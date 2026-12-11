# vitest-setup

The Vitest config engine-runtime, blender-cli and godot-cli share (`packageConfig` in `src/config.ts`): Vitest through Bun, forks, the real temp path, and coverage held at 100% and written even when a test fails, so fallow scores a failing package on what ran, where a package's config names only its own setup files.

Their tests start Bun processes, and Bun records no coverage for them: it ignores `NODE_V8_COVERAGE`. The setup records it:

- **In the child**: the config gives every Bun child `src/child-coverage.ts` as a preload, through `BUN_OPTIONS`. The preload serves each `src/` file as a `Bun.build` of that file alone (`src/coverage-build.ts`), whose output opens with `// @bun`, so Bun runs it without reprinting it. At exit, the child writes the inspector's precise coverage of those files to `.tmp/child-coverage/`.
- **In the run**: the coverage provider (`src/coverage-provider.ts`, Vitest's V8 provider) builds each file the same way, maps the child's offsets through that build's source map (`src/child-report.ts`), and adds the hits onto the test workers' coverage of the file (`src/project-coverage.ts`). Bun's source map is sparse, so a child's entry may start later on its line or end on another line: it counts for the workers' entry that starts where it does, or nearest before it on the same line, and a branch for the one whose arms start where its arms do.

A child killed by a signal writes nothing, so code that only such a child runs stays uncovered.

`tests/coverage-run.test.ts` runs the whole of it on `tests/fixtures/demo`, a package whose suite reaches 100% only through a child process's coverage. The preload and the provider's two files are left out of this package's own coverage: Bun loads a preload before any plugin, and Vitest loads a provider through its own module runner.
