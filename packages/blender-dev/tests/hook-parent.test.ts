// A command git runs as a commit hook ends with the process that started it: a killed `git commit`
// sends its hook no signal, and the run would otherwise go on with nobody waiting for it (#624).
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { alive } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { scratch, session } from './fake.ts'

const cli = join(import.meta.dirname, '../src/cli.ts')

// The pid files a test's processes write, and its parent, stopped after it however it ends.
const pidFiles: string[] = []
const parents: Bun.Subprocess[] = []
afterEach(async () => {
  for (const parent of parents.splice(0)) {
    parent.kill('SIGKILL')
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
    await parent.exited
  }
  for (const path of pidFiles.splice(0))
    try {
      process.kill(Number(readFileSync(path, 'utf8')), 'SIGKILL')
    } catch {
      // Never written, or already gone.
    }
})

it('a command run from a commit hook ends when the process that started it exits', async () => {
  const dir = scratch()
  const started = join(dir, 'blender.pid')
  // A Blender that records its pid, then runs until stopped.
  const blender = join(dir, 'blender')
  writeFileSync(
    blender,
    `#!/bin/sh\ncase "$*" in *--version*) echo "Blender 5.1.1"; exit 0;; esac\necho $$ > "${started}"\nexec sleep 60\n`,
  )
  chmodSync(blender, 0o755)
  const s = session(blender)
  writeFileSync(join(s.cwd, 'slow.py'), '')
  const toolPid = join(dir, 'tool.pid')
  pidFiles.push(started, toolPid)
  // The hook's parent, as git is: it starts blender-dev and waits for it.
  const parent = Bun.spawn(
    [
      'sh',
      '-c',
      '"$1" "$2" run slow.py & echo $! > "$3"; wait',
      'git',
      process.execPath,
      cli,
      toolPid,
    ],
    {
      cwd: s.cwd,
      env: { ...s.env, GIT_INDEX_FILE: join(dir, 'index') },
      stdout: 'ignore',
      stderr: 'ignore',
    },
  )
  parents.push(parent)
  await expect
    .poll(() => [started, toolPid].every((path) => existsSync(path)), {
      timeout: 20_000,
      interval: 50,
    })
    .toBe(true)
  const tool = Number(readFileSync(toolPid, 'utf8'))
  parent.kill('SIGKILL')
  await parent.exited
  await expect.poll(() => alive(tool), { timeout: 15_000, interval: 50 }).toBe(false)
})
