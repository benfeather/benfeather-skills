// A pass key and record at their edges: no git, git failing, a pinned run, and the cap on passes.
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { checkoutTree, gitTree, keepPass, passKey } from '../../src/verify/passes.ts'
import { defined, useFixtures } from '../support/fixtures.ts'
import { passCheckout } from '../support/pass-fixture.ts'

const fixture = useFixtures()

it('a project outside git has no tree, so no pass key', () => {
  const root = mkdtempSync(join(tmpdir(), 'passes-no-git-'))
  writeFileSync(join(root, 'project.godot'), 'config_version=5\n')
  const ws = workspace(root)
  expect(checkoutTree(ws)).toBeUndefined()
  expect(
    passKey({ ws, env: {}, signal: new AbortController().signal }, 'verify', {}),
  ).toBeUndefined()
})

it('a git call that fails gives no answer, and a tree git cannot add has none', () => {
  const { f } = passCheckout(fixture)
  expect(gitTree(f.ws, ['rev-parse', '--verify', '--quiet', 'no-such-ref'])).toBeUndefined()
  f.write('locked.md', '# Locked\n')
  chmodSync(join(f.ws.root, 'locked.md'), 0o000)
  try {
    expect(checkoutTree(f.ws)).toBeUndefined()
  } finally {
    chmodSync(join(f.ws.root, 'locked.md'), 0o644)
  }
})

it('before the first commit, with no index yet, the tree is what the checkout holds', () => {
  const root = mkdtempSync(join(tmpdir(), 'passes-unborn-'))
  writeFileSync(join(root, 'project.godot'), 'config_version=5\n')
  git(root, ['init', '-q'])
  expect(checkoutTree(workspace(root))).toMatch(/^[0-9a-f]{40}$/u)
})

it("a pinned run's pass is kept only while the run still judges its pinned tree", () => {
  const { f, ctx } = passCheckout(fixture)
  const tree = git(f.ws.root, ['rev-parse', 'HEAD^{tree}'])
  const pinned = { ...ctx, env: { ...ctx.env, GODOT_CLI_PINNED_TREE: tree } }
  const key = defined(passKey(pinned, 'verify', {}))
  expect(key.pinned).toBe(true)
  expect(keepPass({ ...ctx, env: { ...ctx.env, GODOT_CLI_PINNED_TREE: '' } }, key)).toBe(false)
  expect(keepPass(pinned, key)).toBe(true)
})

it('past 500 passes the oldest go', () => {
  const { f, ctx } = passCheckout(fixture)
  const dir = join(f.ws.state, 'passes')
  mkdirSync(dir, { recursive: true })
  for (let index = 0; index < 500; index++) writeFileSync(join(dir, `old-${index}.json`), '{}')
  expect(keepPass(ctx, defined(passKey(ctx, 'verify', {})))).toBe(true)
  expect(readdirSync(dir).filter((name) => name.endsWith('.json'))).toHaveLength(500)
})

it('with no PATH the engine is found only by its own path', () => {
  const { ctx } = passCheckout(fixture)
  const { GODOT: _godot, PATH: _path, ...bare } = ctx.env
  expect(defined(passKey({ ...ctx, env: bare }, 'verify', {})).engine).toBe('unavailable')
})
