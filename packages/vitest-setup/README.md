# vitest-setup

The Vitest config engine-runtime, blender-cli and godot-cli share (`packageConfig` in `src/config.ts`): Vitest through Bun, forks, the real temp path, and coverage held at 100% and written even when a test fails, so fallow scores a failing package on what ran, where a package's config names only its own setup files.

Their tests start Bun processes, and Bun records no coverage for them: it ignores `NODE_V8_COVERAGE`. The setup records it:

- **In the child**: the config gives every Bun child `src/child-coverage.ts` as a preload, through `BUN_OPTIONS`. The preload serves each `src/` file as a `Bun.build` of that file alone (`src/coverage-build.ts`), whose output opens with `// @bun`, so Bun runs it without reprinting it. At exit, the child writes the inspector's precise coverage of those files to `.tmp/child-coverage/`.
- **In the run**: the coverage provider (`src/coverage-provider.ts`, Vitest's V8 provider) builds each file the same way, maps the child's offsets through that build's source map (`src/child-report.ts`), and adds the hits onto the test workers' coverage of the file (`src/project-coverage.ts`). Bun's source map is sparse, so a child's entry may start later on its line or end on another line: it counts for the workers' entry that starts where it does, or nearest before it on the same line, and a branch for the one whose arms start where its arms do.

A child killed by a signal writes nothing, so code that only such a child runs stays uncovered.

`tests/coverage-run.test.ts` runs the whole of it on `tests/fixtures/demo`, a package whose suite reaches 100% only through a child process's coverage. The preload and the provider's two files are left out of this package's own coverage: Bun loads a preload before any plugin, and Vitest loads a provider through its own module runner.

Bun also drops the coverage of a module it has collected, so a test that needs a module loaded anew loads it with `freshLoad` (`@benfeather-skills/vitest-setup/fresh-load`), which keeps each load for the run. Lint refuses `vi.resetModules` anywhere else.

## Waits

The gate gives the same result on a loaded machine as on a quiet one, so no test's verdict hangs on how fast it ran. `src/waits.ts` (`@benfeather-skills/vitest-setup/waits`) owns the limits, for every suite:

- **Wait for an event**: `until(probe)` polls for the state the test needs next. A sleep, or a limit of the test's own, is a guess at how fast the machine is.
- **A limit the test isn't about** is `waitLimitMs`, passed to whatever takes a timeout: it ends what hangs, and no load reaches it. `testLimitMs` is longer, so a hang names what never came.
- **A deadline the test is about** is brought on once the state it needs is there, by stepping the clock (vitest's fake `Date`, or engine-runtime's `steppedClock`), or is short where nothing else can end the run.
- **"At once"** is a wait longer than the test that the call must not take, never a number of milliseconds it must beat.

`scripts/under-load.sh COMMAND` runs a command beside 2 busy processes per core, to prove it.
