// Rolling back a failed extension install: each script back as it was unless changed since, the
// folders it made removed when empty, and every rollback failure reported beside the install's.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { restoreExtensionInstall } from '../../src/mcp-extension/restore-extension-install.ts'
import { useFixtures } from '../support/fixtures.ts'

const fixture = useFixtures()

const stamped = Buffer.from('extends RefCounted # ours\n')
const failed = new ToolError('EXTENSION_INSTALL_FAILED', 'The install failed.', { n: 1 })

/**
 * What the rollback throws.
 * @param changes - The changes.
 * @param failure - The failure.
 * @returns What the rollback throws.
 */
async function rollback(
  changes: Parameters<typeof restoreExtensionInstall>[0],
  failure: unknown = failed,
): Promise<unknown> {
  try {
    return await restoreExtensionInstall(changes, failure)
  } catch (error) {
    return error
  }
}

it('a partial write that never began, or of a new script, is undone; a script changed since stays', async () => {
  const dir = fixture({}).ws.root
  const [never, fresh, edited] = ['never.gd', 'fresh.gd', 'edited.gd'].map((name) =>
    join(dir, name),
  )
  writeFileSync(fresh ?? '', 'half')
  writeFileSync(edited ?? '', 'theirs')
  writeFileSync(`${edited}.uid`, 'uid://keep')
  const thrown = await rollback({
    writes: [
      { file: never ?? '', copy: null, stamped, hadUid: false, partial: true },
      { file: fresh ?? '', copy: null, stamped, hadUid: false, partial: true },
      { file: edited ?? '', copy: null, stamped, hadUid: true },
    ],
    removals: [],
    missingDirs: [],
  })
  expect(thrown).toBe(failed)
  expect(existsSync(never ?? '')).toBe(false)
  expect(existsSync(fresh ?? '')).toBe(false)
  expect(readFileSync(edited ?? '', 'utf8')).toBe('theirs')
})

it('our own write is undone, keeping the .uid the script had', async () => {
  const dir = fixture({}).ws.root
  const file = join(dir, 'ours.gd')
  writeFileSync(file, stamped)
  writeFileSync(`${file}.uid`, 'uid://kept')
  await rollback({
    writes: [{ file, copy: Buffer.from('before'), stamped, hadUid: true }],
    removals: [],
    missingDirs: [],
  })
  expect(readFileSync(file, 'utf8')).toBe('before')
  expect(existsSync(`${file}.uid`)).toBe(true)
})

it('the folders the install made go when empty, outermost last, and a missing or full one stays', async () => {
  const dir = fixture({}).ws.root
  const [outer, inner, full] = ['made', 'made/inner', 'full'].map((name) => join(dir, name))
  mkdirSync(inner ?? '', { recursive: true })
  mkdirSync(full ?? '')
  writeFileSync(join(full ?? '', 'kept.gd'), 'kept')
  await rollback({
    writes: [],
    removals: [],
    missingDirs: [outer ?? '', inner ?? '', full ?? '', join(dir, 'gone')],
  })
  expect(existsSync(outer ?? '')).toBe(false)
  expect(existsSync(full ?? '')).toBe(true)
})

it('a rollback step that fails is reported with the install failure, keeping its code', async () => {
  const dir = fixture({}).ws.root
  // A removed script whose folder is gone can't be put back.
  const removals = [{ file: join(dir, 'gone/old.gd'), copy: Buffer.from('old'), uid: null }]
  const coded = await rollback({ writes: [], removals, missingDirs: [] })
  expect(coded).toBeInstanceOf(ToolError)
  expect(coded).toMatchObject({
    code: 'EXTENSION_INSTALL_FAILED',
    message: expect.stringContaining('Rolling the install back also failed') as unknown,
  })
  const plain = await rollback({ writes: [], removals, missingDirs: [] }, 'disk full')
  expect(plain).toBeInstanceOf(AggregateError)
  expect(plain).toMatchObject({ message: expect.stringContaining('disk full') as unknown })
})
