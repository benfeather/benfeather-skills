import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { type Exec, spawnExec } from '../src/exec.ts'
import { sandboxExecSeal } from '../src/seal-macos.ts'
import { LOOK } from './look-script.ts'

const PATH = Bun.env['PATH'] ?? ''

describe.skipIf(process.platform !== 'darwin')('sandboxExecSeal on macOS', () => {
  const planted: string[] = []
  let scratch = ''
  let folder = ''
  let sealed: Exec = spawnExec

  /**
   * Makes a folder holding a file, deleted after the tests.
   *
   * @param parent - Where to make it.
   * @returns The file's path.
   */
  async function plant(parent: string): Promise<string> {
    const dir = await mkdtemp(join(parent, '.evals-seal-'))
    planted.push(dir)
    await writeFile(join(dir, 'secret'), 'x')
    return join(dir, 'secret')
  }

  /**
   * Seals a program that sees one folder.
   *
   * @param program - The program.
   * @param path - The `PATH` it is found on.
   * @returns Runs commands sealed.
   */
  async function sealFor(program: string, path: string): Promise<Exec> {
    const sealing = await sandboxExecSeal({
      folders: [folder],
      tmpDir: join(scratch, 'tmp'),
      env: { PATH: path },
      program,
      exec: spawnExec,
    })
    if ('refusal' in sealing) throw new Error(sealing.refusal)
    return sealing.exec
  }

  beforeAll(async () => {
    scratch = await realpath(await mkdtemp(join(tmpdir(), 'evals-seal-')))
    planted.push(scratch)
    folder = join(scratch, 'only')
    await Promise.all([mkdir(folder), mkdir(join(scratch, 'tmp'))])
    sealed = await sealFor('sh', PATH)
  })

  afterAll(async () => {
    await Promise.all(planted.map((path) => rm(path, { recursive: true, force: true })))
  })

  it('hides every home, temp folder and volume, by each of their names', async () => {
    const userTemp = (await spawnExec(['getconf', 'DARWIN_USER_TEMP_DIR'])).stdout.trim()
    const [home, shared, tmp, varFolders, beside] = await Promise.all(
      [homedir(), '/Users/Shared', '/tmp', userTemp, scratch].map((parent) => plant(parent)),
    )
    const { dev, ino } = await stat(home ?? '')
    const hidden = {
      home,
      shared,
      tmp,
      varFolders,
      beside,
      homes: '/Users',
      volumes: '/Volumes',
      startupVolume: `/Volumes/Macintosh HD${home}`,
      dataVolume: `/System/Volumes/Data${home}`,
      byInode: `/.vol/${dev}/${ino}`,
      store: '/nix/store',
    }
    const { stderr } = await sealed(['cat', home ?? ''])
    expect(stderr).toContain('No such file or directory')
    const args = Object.entries(hidden).map(([name, path]) => `${name}=${path}`)
    const look = ['sh', '-c', LOOK, 'agent', ...args]
    expect((await spawnExec(look)).stdout).not.toContain('hidden')
    expect((await sealed(look)).stdout.trim().split('\n')).toEqual(
      Object.keys(hidden).map((name) => `${name}:hidden`),
    )
  })

  it('writes in its folder and temp folder, and nowhere else', async () => {
    const outside = await plant('/Users/Shared')
    const { stdout } = await sealed([
      'sh',
      '-c',
      'for to in "$PWD/made" "$TMPDIR/made" "$1" "$(dirname "$1")/made"; do echo made >"$to" && echo yes || echo no; done',
      'agent',
      outside,
    ])
    expect(stdout.trim().split('\n')).toEqual(['yes', 'yes', 'no', 'no'])
  })

  it('hides a program of the store that PATH does not lead to', async () => {
    const node = await realpath(Bun.which('node') ?? '')
    const needed = ['sh', 'git', 'cat', 'nix-store'].map((name) => dirname(Bun.which(name) ?? ''))
    const exec = await sealFor('sh', needed.join(':'))
    const read = ['sh', '-c', 'head -c 1 "$1" >/dev/null', 'agent', node]
    expect((await sealed(read)).exitCode).toBe(0)
    expect((await exec(read)).exitCode).not.toBe(0)
  })

  it('shows a program from outside the system’s folders, and nothing beside it', async () => {
    const bin = dirname(await plant(scratch))
    const script = '#!/bin/sh\necho ran\ncat "$(dirname "$0")/secret"\n'
    await writeFile(join(bin, 'tool'), script, { mode: 0o755 })
    const exec = await sealFor('tool', `${bin}:${PATH}`)
    expect((await exec(['tool'])).stdout).toBe('ran\n')
  })

  it('runs a Bun script’s node as Bun, through links Bun keeps in the hidden /tmp', async () => {
    const scripts = { runtime: 'node -p process.versions.bun' }
    await writeFile(join(folder, 'package.json'), JSON.stringify({ scripts }))
    const { stdout } = await sealed(['bun', '--bun', '--silent', 'run', 'runtime'])
    expect(stdout.trim()).toBe(Bun.version)
  })

  it('leaves another process running, and has no ps to read its arguments with', async () => {
    const other = Bun.spawn(['sh', '-c', 'read -r _', 'secret-argument'], { stdin: 'pipe' })
    try {
      const ps = ['ps', '-ww', '-o', 'args=', '-p', `${other.pid}`]
      expect((await spawnExec(ps)).stdout).toContain('secret-argument')
      expect((await sealed(['sh', '-c', ps.join(' ')])).stdout).toBe('')
      expect((await sealed(['sh', '-c', `kill ${other.pid}`])).exitCode).not.toBe(0)
      expect(other.exitCode).toBeNull()
    } finally {
      other.kill()
    }
  })
})
