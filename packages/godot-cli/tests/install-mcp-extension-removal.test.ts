// An upgrade's removal of the stale scripts an older bundle left: a removal that fails puts back
// what it took, and a project ahead of the shipped bundle loses nothing.
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { installMcpExtension } from '../src/operations/install-mcp-extension.ts'
import { addon, cleanProjects, project, readCopy, shipped, stamp } from './extension-project.ts'

// The file system is the seam: rmSync throws for the paths the test names, as a read-only or busy
// file would.
const removal = vi.hoisted(() => ({ fails: (_path: string) => false }))
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>()
  return {
    ...fs,
    rmSync: (path: string, options?: Parameters<typeof fs.rmSync>[1]) => {
      if (removal.fails(String(path)))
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

const shippedVersion = Number(/^const VERSION := (\d+)$/mu.exec(shipped)?.[1])
const withVersion = (version: number) =>
  shipped.replace(/^const VERSION := \d+$/mu, `const VERSION := ${version}`)

/** A project at the VERSION given, holding stamped helpers the shipped bundle lacks, with .uids. */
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
  // Whichever stale script goes second fails, so the first is already gone.
  let removed = 0
  removal.fails = (path) => path.endsWith('.gd') && stale.some(({ script }) => script === path)
    ? ++removed > 1
    : false
  await expect(installMcpExtension(root, addon)).rejects.toMatchObject({ code: 'EPERM' })
  for (const { script, copy, uid } of stale) {
    expect(readCopy(script)).toBe(copy)
    expect(readCopy(`${script}.uid`)).toBe(uid)
  }
  expect(readCopy(file)).toBe(main)
})

it('a removal that takes the script but not its .uid puts the script back', async () => {
  const { root, stale } = withStale(shippedVersion - 1, ['dropped.gd'])
  const [{ script, copy, uid }] = stale
  removal.fails = (path) => path === `${script}.uid`
  await expect(installMcpExtension(root, addon)).rejects.toMatchObject({ code: 'EPERM' })
  expect(readCopy(script)).toBe(copy)
  expect(readCopy(`${script}.uid`)).toBe(uid)
})

it('a project bundle newer than the shipped one keeps the scripts the shipped one lacks', async () => {
  const { root, file, main, stale } = withStale(shippedVersion + 1, ['later.gd'])
  const outcomes = await installMcpExtension(root, addon)
  expect(outcomes.map(({ found }) => found)).not.toContain('removed')
  expect(readCopy(stale[0].script)).toBe(stale[0].copy)
  expect(readCopy(file)).toBe(main)
})
