// An upgrade's removal of the stale scripts an older bundle left: a removal that fails puts back
// what it took, and a project ahead of the shipped bundle loses nothing.
import { type RmOptions, type rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { installMcpExtension } from '../../src/mcp-extension/install-mcp-extension.ts'
import {
  addon,
  cleanProjects,
  project,
  readCopy,
  stamp,
  shippedVersion,
  withVersion,
} from '../support/extension-project.ts'

// The file system is the seam: rmSync throws for the paths the test names, as a read-only or busy
// file would.
const removal = vi.hoisted(() => ({ fails: (_path: string): boolean => false }))
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<Readonly<Record<string, unknown>> & { rmSync: typeof rmSync }>()
  return {
    ...fs,
    rmSync: (path: string, options?: Readonly<RmOptions>) => {
      if (removal.fails(path))
        throw Object.assign(new Error(`EPERM: operation not permitted, unlink '${path}'`), {
          code: 'EPERM',
        })
      fs.rmSync(path, options)
    },
  }
})

afterEach(() => {
  removal.fails = () => false
  cleanProjects()
})

/**
 * Fails the removal of the scripts given after the first of them is gone, in whatever order.
 * @param scripts - The scripts.
 * @returns What it gives.
 */
function failsAfterFirst(scripts: readonly string[]): (path: string) => boolean {
  let removed = 0
  return (path) => scripts.includes(path) && ++removed > 1
}

/**
 * A project at the VERSION given, holding stamped helpers the shipped bundle lacks, with .uids.
 * @param version - The version.
 * @param names - The names.
 * @returns A project at the VERSION given, holding stamped helpers the shipped bundle lacks, with
 *   .uids.
 */
function withStale(version: number, names: readonly string[]) {
  const { root, file } = project(stamp(withVersion(version)))
  const stale = names.map((name) => {
    const script = join(dirname(file), name)
    writeFileSync(script, stamp(`extends RefCounted\n# ${name}\n`))
    writeFileSync(`${script}.uid`, `uid://${name}\n`)
    return { script, copy: readCopy(script), uid: readCopy(`${script}.uid`) }
  })
  return { root, file, main: readCopy(file), stale }
}

it('an offline upgrade that fails partway through its removals puts back each script it removed', async () => {
  const { root, file, main, stale } = withStale(shippedVersion - 1, ['one.gd', 'two.gd'])
  removal.fails = failsAfterFirst(stale.map(({ script }) => script))
  await expect(installMcpExtension(root, addon)).rejects.toMatchObject({ code: 'EPERM' })
  for (const { script, copy, uid } of stale) {
    expect(readCopy(script)).toBe(copy)
    expect(readCopy(`${script}.uid`)).toBe(uid)
  }
  expect(readCopy(file)).toBe(main)
})

it('a removal that takes the script but not its .uid puts the script back', async () => {
  const { root, stale } = withStale(shippedVersion - 1, ['dropped.gd'])
  const uids = new Set(stale.map(({ script }) => `${script}.uid`))
  removal.fails = (path) => uids.has(path)
  await expect(installMcpExtension(root, addon)).rejects.toMatchObject({ code: 'EPERM' })
  for (const { script, copy, uid } of stale) {
    expect(readCopy(script)).toBe(copy)
    expect(readCopy(`${script}.uid`)).toBe(uid)
  }
})

it('a project bundle newer than the shipped one keeps the scripts the shipped one lacks', async () => {
  const { root, file, main, stale } = withStale(shippedVersion + 1, ['later.gd'])
  const outcomes = await installMcpExtension(root, addon)
  expect(outcomes.map(({ found }) => found)).not.toContain('removed')
  for (const { script, copy } of stale) expect(readCopy(script)).toBe(copy)
  expect(readCopy(file)).toBe(main)
})
