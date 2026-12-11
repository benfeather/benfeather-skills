import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { listJobs } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { loadExtensions } from '../../src/core/extensions.ts'
import { lease } from '../../src/core/locks.ts'
import { execute, operations, z } from '../../src/core/operations.ts'
import { entryPointPath } from '../../src/entry-point.ts'
import { cliPath, defined, fixture, scratch } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []

/**
 * The module a godot-cli link at `link` re-exports.
 * @param link - The link.
 * @returns The module a godot-cli link at `link` re-exports.
 */
const linkedEntry = (link: string) =>
  /^export \* from "([^"]+)"/u.exec(readFileSync(join(link, 'index.ts'), 'utf8'))?.[1]
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

it("a project's extension defines operations with the toolkit's zod, loaded once", async () => {
  const f = fixture()
  fixtures.push(f)
  f.write(
    'extension.ts',
    `import { define, z } from 'godot-cli'
define({
  name: 'fixture shout',
  description: 'Extension fixture',
  schema: z.object({ text: z.string() }).strict(),
  handler: (_ctx, input) => input.text.toUpperCase(),
})
`,
  )
  f.write('godot-cli.json', JSON.stringify({ devShell: 'none', extensions: ['extension.ts'] }))
  await loadExtensions(f.ws)
  await loadExtensions(f.ws)
  const op = defined(operations.get('fixture shout'))
  expect(z.toJSONSchema(op.schema)).toMatchObject({ required: ['text'] })
  expect(await execute('fixture shout', { text: 'earwig' }, f.ws.root)).toMatchObject({
    ok: true,
    data: 'EARWIG',
  })
  expect(linkedEntry(join(f.ws.root, 'node_modules/godot-cli'))).toBe(entryPointPath('extension'))
})

it('repointing the tool link clears stale Vitest transforms and reusing it keeps the cache', async () => {
  const f = fixture({
    'extension.ts': 'export {}',
    'godot-cli.json': JSON.stringify({ devShell: 'none', extensions: ['extension.ts'] }),
  })
  fixtures.push(f)
  const link = join(f.ws.root, 'node_modules/godot-cli')
  const cache = join(f.ws.root, 'node_modules/.vitest-cache')
  const transform = join(cache, 'transform.js')
  mkdirSync(cache, { recursive: true })
  symlinkSync('old-build', link)
  writeFileSync(transform, 'stale')
  await loadExtensions(f.ws)
  expect(linkedEntry(link)).toBe(entryPointPath('extension'))
  expect(existsSync(transform)).toBe(false)

  mkdirSync(cache, { recursive: true })
  writeFileSync(transform, 'current')
  await loadExtensions(f.ws)
  expect(readFileSync(transform, 'utf8')).toBe('current')
})

it('leaves a real godot-cli package in node_modules alone', async () => {
  const f = fixture({
    'extension.ts': 'export {}',
    'godot-cli.json': JSON.stringify({ devShell: 'none', extensions: ['extension.ts'] }),
    'node_modules/godot-cli/package.json': JSON.stringify({ name: 'godot-cli', version: '1.0.0' }),
  })
  fixtures.push(f)
  await loadExtensions(f.ws)
  expect(readFileSync(join(f.ws.root, 'node_modules/godot-cli/package.json'), 'utf8')).toContain(
    '"version":"1.0.0"',
  )
})

it("a fresh checkout's first run loads its extension against the running tool, not a parent folder's stale link", () => {
  // A worktree inside the main checkout: the main checkout's link is to an older build (#374).
  mkdirSync(scratch, { recursive: true })
  const parent = mkdtempSync(join(scratch, 'parent-'))
  const stale = join(parent, 'node_modules/godot-cli')
  mkdirSync(stale, { recursive: true })
  writeFileSync(
    join(stale, 'package.json'),
    JSON.stringify({ type: 'module', exports: './index.ts' }),
  )
  writeFileSync(join(stale, 'index.ts'), 'export const build = "stale"\n')
  const f = fixture(
    {
      'extension.ts': `import { define, z } from 'godot-cli'
define({ name: 'fixture fresh', description: 'Extension fixture', schema: z.object({}).strict(), handler: () => null })
`,
      'godot-cli.json': JSON.stringify({ devShell: 'none', extensions: ['extension.ts'] }),
    },
    { under: parent },
  )
  try {
    // Started in the checkout, as an agent runs it: Bun reads its working directory at startup.
    const proc = Bun.spawnSync(['bun', cliPath, '--json', 'help'], {
      cwd: f.ws.root,
      stdout: 'pipe',
      stderr: 'pipe',
    })
    expect(proc.stdout.toString()).toContain('fixture fresh')
    expect(proc.exitCode).toBe(0)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

it('a bundled extension loads by its godot-cli/ name; an unknown one is refused', async () => {
  const f = fixture()
  fixtures.push(f)
  f.write('godot-cli.json', JSON.stringify({ devShell: 'none', extensions: ['godot-cli/merge'] }))
  await loadExtensions(f.ws)
  expect(operations.has('merge check')).toBe(true)
  f.write('godot-cli.json', JSON.stringify({ devShell: 'none', extensions: ['godot-cli/nope'] }))
  await expect(loadExtensions(f.ws)).rejects.toMatchObject({ code: 'UNKNOWN_EXTENSION' })
})

it("a project's job-backed operation queues for the checkout lease and hands it to its children", async () => {
  const f = fixture()
  fixtures.push(f)
  f.write(
    'extension.ts',
    `import { define, z } from 'godot-cli'
define({
  name: 'fixture sweep',
  description: 'Extension fixture: a job whose engine runs are godot-cli children',
  schema: z.object({}).strict(),
  job: true,
  handler: (ctx) => ctx.env['ENGINE_RUNTIME_ADMISSION'] !== undefined,
})
define({
  name: 'fixture sheet',
  description: 'Extension fixture: a job that leaves the checkout alone',
  schema: z.object({}).strict(),
  job: true,
  exclusive: false,
  handler: () => null,
})
`,
  )
  f.write('godot-cli.json', JSON.stringify({ devShell: 'none', extensions: ['extension.ts'] }))
  const release = await lease(join(f.ws.state, 'locks/workspace'), 'scenario run')
  const running = execute('fixture sweep', {}, f.ws.root, { inLine: true })
  let queued = listJobs(f.ws)[0]
  while (queued === undefined) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await Bun.sleep(20)
    queued = listJobs(f.ws)[0]
  }
  expect(queued).toMatchObject({ operation: 'fixture sweep', state: 'queued' })
  release()
  // Its children (an inner engine run) take the lease it holds rather than wait on it.
  expect(await running).toMatchObject({ ok: true, data: true })
  expect(defined(operations.get('fixture sheet')).exclusive).toBe(false)
})
