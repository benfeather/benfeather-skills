// The end of a network run, whose closing mark reads the sources its command may have changed.
import { existsSync, readFileSync, rmSync, utimesSync } from 'node:fs'
import { join } from 'node:path'

import { repo } from '@benfeather-skills/engine-runtime/testing'
import { expect, it } from 'vitest'

import { mark } from '../../src/change/mark.ts'
import { privateCommand } from '../../src/core/environment.ts'

const sources = ['game/a.gd', 'game/b.gd', 'game/c.gd']

/**
 * A checkout of files old enough for git to trust their times, and what git read of them since:
 * their clean filter, as Git LFS has one, logs each content git compares.
 * @returns The checkout, and the paths read since it was last asked.
 */
function watchedRepo() {
  const r = repo()
  const log = join(r.ws.root, '.git/read.log')
  r.git(['config', 'filter.watch.clean', `echo %f >> '${log}'; cat`])
  r.write('.gitattributes', '*.gd filter=watch\n')
  for (const path of sources) {
    r.write(path, `# ${path}\n`)
    utimesSync(join(r.ws.root, path), 1_000_000, 1_000_000)
  }
  r.commit('Sources')
  const read = () => {
    const paths = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []
    rmSync(log, { force: true })
    return paths
  }
  read()
  return { ...r, read }
}

it('a git run on the private network reads no unchanged file, and leaves the closing mark none to read (#213)', () => {
  const { ws, read } = watchedRepo()
  const opening = mark(ws)
  const inside = Bun.spawnSync(privateCommand(['git', 'diff', 'HEAD']), { cwd: ws.root })
  expect(inside.stderr.toString()).toBe('')
  expect(inside.exitCode).toBe(0)
  expect(mark(ws)).toEqual(opening)
  expect(read()).toEqual([])
})
