// A merge commit's gate also judges the branch's own files under the rules the merge brings in.
import { chmodSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { git, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { concludingMergeVariable } from '../../src/setup/concluding-merge.ts'
import { commitPaths } from '../../src/verify/staged.ts'
import { useFixtures } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

const fixture = useFixtures()

// A formatter that passes every script, and the stricter one the merge brings in.
const lenient = '#!/bin/sh\nexit 0\n'
const strict =
  '#!/bin/sh\nfor a; do case $a in -*) ;; *) ! grep -q bad "$a" || exit 1 ;; esac; done\n'

const commit = (root: string, message: string) => {
  git(root, ['add', '.'])
  git(root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', message])
}

type Merge = Readonly<{
  /** The files incoming writes, given the formatter's path. */
  incoming: (fmt: string) => Readonly<Record<string, string>>
  own: Readonly<Record<string, string>>
}>

/**
 * A checkout midway through `git merge --no-commit incoming`: from a base with the lenient
 * formatter, incoming writes its files and the branch commits its own, which the merge leaves be.
 * @param merge - The merge.
 * @param merge.incoming - The incoming.
 * @param merge.own - Its own.
 * @returns A checkout midway through `git merge --no-commit incoming`.
 */
function merging({ incoming, own }: Merge) {
  const f = fixture({ 'game/base.gd': 'extends Node\n' })
  const fmt = join(f.ws.root, 'fmt.sh')
  f.write('godot-cli.json', JSON.stringify(profile(fmt)))
  f.write('fmt.sh', lenient)
  chmodSync(fmt, 0o755)
  commit(f.ws.root, 'Lenient formatter')
  const branch = git(f.ws.root, ['branch', '--show-current']).trim()
  git(f.ws.root, ['checkout', '-qb', 'incoming'])
  for (const [path, text] of Object.entries(incoming(fmt))) f.write(path, text)
  commit(f.ws.root, 'Incoming rules')
  git(f.ws.root, ['checkout', '-q', branch])
  for (const [path, text] of Object.entries(own)) f.write(path, text)
  commit(f.ws.root, 'Own files')
  git(f.ws.root, ['merge', '-q', '--no-commit', '--no-ff', 'incoming'])
  return f
}

const profile = (fmt: string, sortJson = false) => ({
  version: 1,
  devShell: 'none',
  format: { gdscript: [fmt], lint: ['true'], sortJson },
})

/**
 * The strict formatter coming in against the branch's own script it rejects.
 * @returns The strict formatter coming in against the branch's own script it rejects.
 */
const strictMerge = () =>
  merging({
    incoming: () => ({ 'fmt.sh': strict }),
    own: { 'game/own.gd': 'extends Node # bad\n' },
  })

const stagedGate = async (root: string) => {
  const result = await inProcess(root, 'verify', { staged: true, noGodot: true }, ownEnv())
  return JSON.stringify(result.error)
}

afterEach(() => {
  for (const name of Object.keys(ownEnv()))
    if (name.startsWith('GITHEAD_') || name === concludingMergeVariable) delete ownEnv()[name]
})

it("a merge commit's gate fails a branch file the incoming formatter rejects", async () => {
  const f = strictMerge()
  const error = await stagedGate(f.ws.root)
  expect(error).toContain('"step":"format","ok":false')
  expect(error).toContain('game/own.gd')
})

it("a merge bringing a format rule fails FORMAT_FAILED on the branch's own untouched file", async () => {
  const f = merging({
    incoming: (fmt) => ({ 'godot-cli.json': JSON.stringify(profile(fmt, true)) }),
    own: { 'data/own.json': '{"b":1,"a":2}\n' },
  })
  const error = await stagedGate(f.ws.root)
  expect(error).toContain('FORMAT_FAILED')
  expect(error).toContain('data/own.json')
})

it('a merge committing at once (pre-merge-commit, before MERGE_HEAD) checks the same files', () => {
  const f = strictMerge()
  const head = git(f.ws.root, ['rev-parse', 'MERGE_HEAD']).trim()
  const during = commitPaths(f.ws, true)
  rmSync(join(f.ws.root, '.git', 'MERGE_HEAD'))
  expect(commitPaths(f.ws, true)).toEqual(['fmt.sh'])
  // Git names each head it brings in to its hooks as GITHEAD_<commit>.
  ownEnv()[`GITHEAD_${head}`] = 'incoming'
  expect(commitPaths(f.ws, true)?.toSorted()).toEqual(during?.toSorted())
  expect(during).toContain('game/own.gd')
})

it('a merge that changes the profile or the lint rules checks the whole project', () => {
  const f = strictMerge()
  f.write('gdlintrc', 'max-line-length: 80\n')
  git(f.ws.root, ['add', 'gdlintrc'])
  expect(commitPaths(f.ws, true)).toBeUndefined()
})
