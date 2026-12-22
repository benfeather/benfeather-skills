// A pinned project's sources where reflinks can't serve (the fallback to links), and its
// submodules, which it takes only as their gitlinks pin them.
import type * as Fs from 'node:fs'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'

import { Job } from '../../src/core/jobs.ts'
import { pinnedEnv } from '../../src/core/pinned-sources.ts'
import { engineProject } from '../../src/engine/godot.ts'
import { fillPinned, pinnedSources } from '../../src/engine/pinned-project.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()
beforeAll(() => {
  mkdirSync(elsewhere, { recursive: true })
})
const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A folder on a filesystem with no reflinks, which a reflink from the checkout can't reach. */
const shm = '/dev/shm'
const elsewhere = existsSync(shm) ? shm : join(tmpdir(), 'no-reflinks')
// A machine with no such filesystem (macOS) has reflinks into that folder refused as one refuses them
vi.mock('node:fs', async (load) => {
  const own = await load<typeof Fs>()
  const copyFileSync: typeof own.copyFileSync = (from, to, mode) => {
    if (String(to).includes('no-reflinks') && mode === own.constants.COPYFILE_FICLONE_FORCE)
      throw Object.assign(new Error('no reflinks'), { code: 'ENOTSUP' })
    own.copyFileSync(from, to, mode)
  }
  return { ...own, default: { ...own, copyFileSync }, copyFileSync }
})

const committed = () =>
  setup({
    'project.godot': '[application]\n',
    'game/a.gd': 'extends Node\n',
    'game/deep/b.gd': 'extends Node\n',
  })

it('where the filesystem has no reflinks, sources are links to the checkout, warned of once', () => {
  const f = committed()
  const project = mkdtempSync(join(elsewhere, 'pinned-'))
  made.push(project)
  const warnings: string[] = []
  const tree = git(f.ws.root, ['rev-parse', 'HEAD^{tree}'])
  fillPinned(project, { checkout: f.ws.root, env: pinnedEnv(tree) }, (message) => {
    warnings.push(message)
  })
  expect(readlinkSync(join(project, 'game/deep/b.gd'))).toBe(join(f.ws.root, 'game/deep/b.gd'))
  expect(readlinkSync(join(project, 'game/a.gd'))).toBe(join(f.ws.root, 'game/a.gd'))
  expect(warnings).toHaveLength(1)
  expect(warnings[0]).toMatch(/can't reflink them \((?:EXDEV|ENOTSUP|EOPNOTSUPP)\)/u)
})

it("a job's private project that can't reflink the checkout warns of it on stderr", () => {
  const f = committed()
  const state = mkdtempSync(join(elsewhere, 'state-'))
  made.push(state)
  const written: string[] = []
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    written.push(String(chunk))
    return true
  })
  try {
    engineProject({
      ws: { ...f.ws, state },
      env: pinnedEnv(git(f.ws.root, ['rev-parse', 'HEAD^{tree}'])),
      signal: new AbortController().signal,
      job: new Job({ ...f.ws, state }, 'verify', {}),
    })
  } finally {
    stderr.mockRestore()
  }
  expect(written.join('')).toMatch(/^godot-cli: warning: the private project links its sources/mu)
})

it("a source the project can't be given fails the run as the filesystem refused it", () => {
  const f = committed()
  const project = mkdtempSync(join(f.ws.root, '..', 'locked-'))
  made.push(project)
  chmodSync(project, 0o555)
  const tree = git(f.ws.root, ['rev-parse', 'HEAD^{tree}'])
  try {
    expect(() =>
      fillPinned(project, { checkout: f.ws.root, env: pinnedEnv(tree) }, () => {}),
    ).toThrow(expect.objectContaining({ code: 'EACCES' }))
  } finally {
    chmodSync(project, 0o755)
  }
})

/**
 * The fixture with a submodule at lib holding lib.gd, committed, and a pinned run on it.
 * @returns The fixture with a submodule at lib holding lib.gd, committed, and a pinned run on it.
 */
function withSubmodule() {
  const f = committed()
  const library = mkdtempSync(join(f.ws.root, '..', 'library-'))
  made.push(library)
  const commit = (root: string, message: string) => {
    git(root, ['add', '-A'])
    git(root, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', message])
  }
  git(library, ['init', '-q'])
  writeFileSync(join(library, 'lib.gd'), 'extends Node\n')
  commit(library, 'Library')
  git(f.ws.root, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', library, 'lib'])
  commit(f.ws.root, 'Submodule')
  const project = () =>
    engineProject({
      ws: f.ws,
      env: pinnedEnv(git(f.ws.root, ['rev-parse', 'HEAD^{tree}'])),
      signal: new AbortController().signal,
      job: new Job(f.ws, 'verify', {}),
    })
  return { f, sub: join(f.ws.root, 'lib'), commit, project }
}

it("a submodule at its gitlink's commit, clean, gives the project its tracked files", () => {
  const { f, sub } = withSubmodule()
  const sources = pinnedSources(f.ws.root, git(f.ws.root, ['rev-parse', 'HEAD^{tree}']))
  const fromLib = sources.filter((source) => source.path.startsWith('lib/'))
  expect(fromLib.map(({ path, from }) => ({ path, from }))).toEqual([
    { path: 'lib/lib.gd', from: join(sub, 'lib.gd') },
  ])
})

it('a submodule with files its commit lacks is refused, SUBMODULE_DIRTY', () => {
  const { sub, project } = withSubmodule()
  writeFileSync(join(sub, 'stray.gd'), 'extends Node\n')
  expect(() => project()).toThrow(expect.objectContaining({ code: 'SUBMODULE_DIRTY' }))
  expect(() => project()).toThrow(/stray\.gd/u)
})

it("a submodule not at its gitlink's commit is refused, SUBMODULE_MOVED", () => {
  const { sub, commit, project } = withSubmodule()
  writeFileSync(join(sub, 'lib.gd'), 'extends Node2D\n')
  commit(sub, 'Moved on')
  expect(() => project()).toThrow(expect.objectContaining({ code: 'SUBMODULE_MOVED' }))
})

it('a submodule never checked out holds nothing, so it is refused as moved', () => {
  const { f, project } = withSubmodule()
  git(f.ws.root, ['submodule', 'deinit', '-q', '-f', 'lib'])
  expect(() => project()).toThrow(
    expect.objectContaining({
      code: 'SUBMODULE_MOVED',
      details: expect.objectContaining({ head: 'nothing' }),
    }),
  )
})

it('a tracked path holding a tab, a newline or a leading dash is a source by its whole name', () => {
  const f = committed()
  const odd = ['game/tab\there.gd', 'game/new\nline.gd', 'game/-dash.gd']
  for (const path of odd) writeFileSync(join(f.ws.root, path), 'extends Node\n')
  git(f.ws.root, ['add', '--', ...odd])
  git(f.ws.root, ['commit', '-qm', 'Odd names'])
  const tree = git(f.ws.root, ['rev-parse', 'HEAD^{tree}'])
  const paths = pinnedSources(f.ws.root, tree).map((source) => source.path)
  expect(paths).toEqual(expect.arrayContaining(odd))
})
