// A command git runs as a commit hook ends with the process that started it: a killed `git commit`
// sends its hook no signal, and the run would otherwise go on with nobody waiting for it (#624).
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { scratch, session } from './fake.ts'

const cli = join(import.meta.dirname, '../src/cli.ts')

const strays: number[] = []
afterEach(() => {
  for (const pid of strays.splice(0))
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // Already gone.
    }
})

/** Whether `pid` has exited: no process, or a zombie its new parent has yet to reap. */
function gone(pid: number): boolean {
  const ps = Bun.spawnSync(['ps', '-o', 'stat=', '-p', String(pid)])
  const stat = ps.stdout.toString().trim()
  return stat === '' || stat.startsWith('Z')
}

/** Resolves once `ready` holds, polling, or fails after `ms`. */
async function until(ready: () => boolean, ms: number): Promise<void> {
  for (let waited = 0; waited < ms && !ready(); waited += 50) await Bun.sleep(50)
  expect(ready()).toBe(true)
}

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
  await until(() => existsSync(started) && existsSync(toolPid), 20_000)
  const tool = Number(readFileSync(toolPid, 'utf8'))
  strays.push(tool, Number(readFileSync(started, 'utf8')))
  parent.kill('SIGKILL')
  await parent.exited
  await until(() => gone(tool), 15_000)
})
