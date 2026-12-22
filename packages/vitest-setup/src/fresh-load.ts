// A module loaded afresh, as a new process loads it, with its coverage kept.
import { vi } from 'vitest'

/** Every fresh load, kept for the run: Bun may collect an unreachable load, its coverage with it. */
const loads: unknown[] = []

/**
 * Loads a module afresh: resets the module registry, then runs `load`, which may mock what the
 * module imports before importing it.
 * @param load - Imports the module, after any vi.doMock of what it imports.
 * @returns The module, loaded anew.
 */
export async function freshLoad<Module>(load: () => Promise<Module>): Promise<Module> {
  // oxlint-disable-next-line vitest/no-restricted-vi-methods -- the one place that also keeps the load
  vi.resetModules()
  const module = await load()
  loads.push(module)
  return module
}
