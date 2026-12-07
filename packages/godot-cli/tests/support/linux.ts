// The tests that need Linux (a network namespace, /proc, Xvfb, sway, GNU rm, Godot) skip where it
// is missing, each with a note naming what it needs and the CI job that runs it.
import { it } from 'vitest'

import { isolation, namespaces, procfs } from './fixtures.ts'

/** The CI job that runs the tests needing Linux, with everything they use installed (#90). */
export const linuxJob = 'engine-tests'

/**
 * Vitest's `it` for tests that need `needs`, which `available` says this machine has: where it is
 * missing, each test skips, noting what it needs and that CI's Linux job runs it.
 * @param available - Whether this machine has what the tests need.
 * @param needs - What they need, for the note.
 * @returns The `it` to declare them with.
 */
export function onLinux(available: boolean, needs: string): typeof it {
  return it.extend<{ linux: undefined }>({
    linux: [
      async ({ skip }, use) => {
        skip(!available, `needs ${needs}; CI's ${linuxJob} job runs it`)
        await use(undefined)
      },
      { auto: true },
    ],
  })
}

/** Whether `tool` is on PATH. */
const has = (tool: string): boolean => Bun.which(tool) !== null

/** Tests that start an engine, a fake one included, in a private network namespace. */
export const inNamespace = onLinux(isolation, 'a private network namespace (unshare and ip)')
/** Tests of what godot-dev reads in /proc: open editors, process command lines. */
export const withProcfs = onLinux(procfs, '/proc')
/** Tests that tell a record from another pid namespace apart. */
export const inPidNamespaces = onLinux(namespaces, 'pid namespaces')
/** Tests that run the real Godot, headless. */
export const withGodot = onLinux(
  isolation && has(process.env['GODOT'] ?? 'godot'),
  'Godot in a private network namespace',
)
/** Tests that draw on a private Xvfb display. */
export const withXvfb = onLinux(isolation && has('Xvfb'), 'Xvfb in a private network namespace')
/** Tests of a private Wayland display's runtime folder, which Linux's `rm --one-file-system` removes. */
export const withGnuRm = onLinux(process.platform === 'linux', "Linux's rm --one-file-system")
