// The Vitest setup engine-runtime, blender-cli and godot-cli share; each config passes only what is its own.
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

import { configDefaults, defineConfig } from 'vitest/config'
import type { ViteUserConfig } from 'vitest/config'

import { childCoverageDirectory, childCoverageVariable } from './child-files.ts'

const here = (file: string): string => fileURLToPath(new URL(file, import.meta.url))

/** What a package's config says for itself. */
export interface PackageTests {
  /** Each file run before every test file, such as the package's pool isolation. */
  readonly setupFiles: readonly string[]
  /** Each test file a run of its own takes instead, such as the packed tarball's test. */
  readonly exclude?: readonly string[]
  /** Each source file no suite can measure, with the reason beside it in the config. */
  readonly unmeasured?: readonly string[]
  /**
   * The coverage a package holds below 100% until a ticket pays it down, each a floor at its
   * measured figure; a measure left out stays at 100%.
   */
  readonly floors?: Readonly<
    Partial<Record<'statements' | 'branches' | 'functions' | 'lines', number>>
  >
}

/**
 * The config of a package whose suite runs through Bun (`bun --bun vitest`), calls Bun's APIs, and
 * starts Bun processes: its coverage counts what those processes run, held at 100% unless it
 * names floors.
 * @param tests - The package's own part of the config.
 * @returns The Vitest config for the package.
 */
export function packageConfig(tests: PackageTests): ViteUserConfig {
  // oxlint-disable-next-line node/no-process-env -- keeps the options the suite was started with
  const options = process.env['BUN_OPTIONS'] ?? ''
  return defineConfig({
    test: {
      include: ['tests/**/*.test.ts'],
      // A fixture may be a package with a suite of its own, which its own test runs
      exclude: [...configDefaults.exclude, 'tests/fixtures/**', ...(tests.exclude ?? [])],
      setupFiles: [...tests.setupFiles],
      pool: 'forks',
      env: {
        // The temp folder by its real path: macOS's /var/folders is a link to /private/var, which
        // git reports for a checkout made there, so a fixture's path and the path the package
        // resolves for it would differ only by the link
        TMPDIR: realpathSync(tmpdir()),
        BUN_OPTIONS: `${options} --preload ${here('./child-coverage.ts')}`.trim(),
        // Vitest's root, as the provider reads it: the folder the suite starts in
        [childCoverageVariable]: childCoverageDirectory(process.cwd()),
      },
      environment: 'node',
      slowTestThreshold: 100,
      testTimeout: 60_000,
      coverage: {
        provider: 'custom',
        customProviderModule: here('./coverage-module.ts'),
        include: ['src/**/*.ts'],
        exclude: [...(tests.unmeasured ?? [])],
        // A gap names its file and lines in the run's output; a full file prints nothing
        reporter: ['text-summary', ['text', { skipFull: true }], 'json'],
        reportsDirectory: './.tmp/coverage',
        thresholds: {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
          ...tests.floors,
        },
      },
    },
  })
}
