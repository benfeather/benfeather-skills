import { realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'
import { z } from 'zod'

import {
  checkoutTree,
  earlierPass,
  keepPass,
  passKey,
  toolkitRevision,
} from '../../src/verify/passes.ts'
import { gateReuse, gateText } from '../../src/verify/reuse.ts'
import { onStagedTree } from '../../src/verify/staged-tree.ts'
import { useFixtures, defined } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'
import { passCheckout } from '../support/pass-fixture.ts'

const fixture = useFixtures()
const checkout = (version?: string) => passCheckout(fixture, version)

const gate = { files: [], changed: false, noGodot: true, staged: false, scenarios: [] }

it('a pass key holds the tree, the engine binary, the toolkit outside it and the options', () => {
  const { f, ctx, engine } = checkout()
  const key = defined(passKey(ctx, 'verify', gate))
  expect(key.operation).toBe('verify')
  expect(key.tree).toBe(git(f.ws.root, ['rev-parse', 'HEAD^{tree}']))
  expect(key.engine.startsWith(`${realpathSync(engine)} `)).toBe(true)
  // The toolkit these tests run lies outside the fixture's tree, so its files are hashed.
  expect(key.toolkit).toMatch(/^[0-9a-f]{64}$/u)
  expect(key.options).toEqual(gate)
  expect(toolkitRevision(f.ws.root, join(f.ws.root, 'tools'))).toBeNull()
  expect(
    defined(passKey({ ...ctx, env: { ...ctx.env, GODOT: 'no-such-godot' } }, 'verify', gate))
      .engine,
  ).toBe('unavailable')
})

it('the same tree finds its pass; a tracked, untracked, option or engine change misses', () => {
  const { f, ctx, id } = checkout()
  const key = defined(passKey(ctx, 'verify', gate))
  expect(earlierPass(f.ws, [key])).toBeUndefined()
  expect(keepPass(ctx, key)).toBe(true)
  expect(earlierPass(f.ws, [defined(passKey(ctx, 'verify', gate))])?.job).toBe(id)
  expect(
    earlierPass(f.ws, [defined(passKey(ctx, 'verify', { ...gate, noGodot: false }))]),
  ).toBeUndefined()

  f.write('README.md', '# Edited\n')
  expect(earlierPass(f.ws, [defined(passKey(ctx, 'verify', gate))])).toBeUndefined()
  git(f.ws.root, ['checkout', '--', 'README.md'])
  expect(earlierPass(f.ws, [defined(passKey(ctx, 'verify', gate))])).toBeDefined()

  f.write('notes.md', '# New\n')
  expect(earlierPass(f.ws, [defined(passKey(ctx, 'verify', gate))])).toBeUndefined()
  rmSync(join(f.ws.root, 'notes.md'))

  // A new Godot in the same place: another binary, so another key.
  f.write('.tmp/godot', '#!/bin/sh\necho 4.8.0.beta1.mono\n')
  expect(defined(passKey(ctx, 'verify', gate)).engine).not.toBe(key.engine)
  expect(earlierPass(f.ws, [defined(passKey(ctx, 'verify', gate))])).toBeUndefined()
})

it('the staged tree is the index, which a commit of the whole checkout shares', async () => {
  const { f } = checkout()
  f.write('README.md', '# Staged\n')
  git(f.ws.root, ['add', 'README.md'])
  f.write('README.md', '# Unstaged\n')
  const staged = await onStagedTree(f.ws, (_, snapshot) => Promise.resolve(snapshot?.object))
  expect(staged).not.toBe(checkoutTree(f.ws))
  f.write('README.md', '# Staged\n')
  expect(checkoutTree(f.ws)).toBe(staged)
})

it("the tree holds a file rewritten at the same size in the index's own second", () => {
  // Racy git: a file staged, then rewritten at the same size within the second the index was
  // written, has the stat the index recorded. Git hashes such an entry again only because the
  // index is no older than it, so the copy checkoutTree adds to must keep the index's time.
  const { f, ctx } = checkout()
  const file = join(f.ws.root, 'racy.txt')
  const index = resolve(f.ws.root, git(f.ws.root, ['rev-parse', '--git-path', 'index']))
  const second = new Date(Math.floor(Date.now() / 1000) * 1000 - 10_000)
  writeFileSync(file, 'staged\n')
  utimesSync(file, second, second)
  git(f.ws.root, ['add', 'racy.txt'])
  utimesSync(index, second, second)
  writeFileSync(file, 'edited\n')
  utimesSync(file, second, second)
  const tree = defined(checkoutTree(ctx.ws))
  expect(git(f.ws.root, ['rev-parse', `${tree}:racy.txt`])).toBe(
    git(f.ws.root, ['hash-object', 'racy.txt']),
  )
})

it('a pass is not kept when the tree changed while it ran, nor found once its job is gone', () => {
  const { f, ctx } = checkout()
  const key = defined(passKey(ctx, 'verify', gate))
  f.write('README.md', '# Changed mid-run\n')
  expect(keepPass(ctx, key)).toBe(false)
  git(f.ws.root, ['checkout', '--', 'README.md'])
  keepPass(ctx, key)
  rmSync(defined(ctx.job).directory, { recursive: true, force: true })
  expect(earlierPass(f.ws, [key])).toBeUndefined()
})

it("a full gate's pass covers a narrower gate on the same tree, unless fresh", () => {
  const { ctx, id } = checkout()
  gateReuse(ctx, { ...gate, noGodot: false }).keep()
  const snapshot = { source: ctx.ws, object: defined(checkoutTree(ctx.ws)) }
  expect(gateReuse(ctx, { ...gate, staged: true }, snapshot).earlier?.job).toBe(id)
  expect(gateReuse(ctx, { ...gate, files: ['README.md'] }).earlier?.job).toBe(id)
  expect(gateReuse(ctx, { ...gate, changed: true }).earlier?.job).toBe(id)
  expect(gateReuse(ctx, { ...gate, staged: true, fresh: true }, snapshot).earlier).toBeUndefined()
  expect(gateReuse(ctx, { ...gate, scenarios: ['smoke'] }).earlier).toBeUndefined()
})

it('verify on a tree it passed returns that pass, naming its job; --fresh runs it again', async () => {
  const { f, env } = checkout()
  const input = { files: ['README.md'], noGodot: true }
  const first = await inProcess(f.ws.root, 'verify', input, env)
  expect(first.ok).toBe(true)
  expect(
    z.looseObject({ steps: z.array(z.unknown()) }).parse(first.data).steps.length,
  ).toBeGreaterThan(0)
  const second = await inProcess(f.ws.root, 'verify', input, env)
  const data = z
    .looseObject({
      verdict: z.looseObject({ outcome: z.string(), line: z.string() }),
      steps: z.array(z.unknown()),
      reused: z.looseObject({ job: z.string() }),
    })
    .parse(second.data)
  // It ran no step, standing on the earlier pass, and says so.
  expect([data.verdict.outcome, data.steps, data.reused.job]).toEqual([
    'nothing ran',
    [],
    first.jobId,
  ])
  expect(data.verdict.line).toBe(`nothing ran: job ${first.jobId} passed this tree`)
  expect(gateText(data)).toMatch(
    new RegExp(`^Reused job ${first.jobId}'s pass .*--fresh runs the gate again\\.$`, 'u'),
  )
  const fresh = await inProcess(f.ws.root, 'verify', { ...input, fresh: true }, env)
  expect(z.looseObject({ reused: z.unknown().optional() }).parse(fresh.data).reused).toBeUndefined()
  expect(gateText(fresh.data)).toMatch(/^ok {4}format[^]*\n\d+ of \d+ steps passed; ok format/u)
  f.write('README.md', '# Edited\n')
  const edited = await inProcess(f.ws.root, 'verify', input, env)
  expect(
    z.looseObject({ reused: z.unknown().optional() }).parse(edited.data).reused,
  ).toBeUndefined()
})
