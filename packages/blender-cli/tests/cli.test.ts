import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { main } from '../src/cli.ts'
import type { Session } from '../src/execute.ts'
import { fakeBlender, freePort, session } from './fake.ts'

/** A started job's printed result, which names the job. */
const jobStarted = z.object({ data: z.object({ jobId: z.string() }) })

/** What a blender-cli command line returned and printed. */
interface Printed {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

/**
 * Runs blender-cli's command line `argv` in `s`, catching what it prints.
 * @param argv - The command line, without the program.
 * @param s - The session it runs in.
 * @returns What it printed, and its exit code.
 */
async function cli(argv: readonly string[], s: Session = session(fakeBlender())): Promise<Printed> {
  const out: string[] = []
  const err: string[] = []
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    out.push(String(chunk))
    return true
  })
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    err.push(String(chunk))
    return true
  })
  try {
    const code = await main(argv, s)
    return { code, stdout: out.join(''), stderr: err.join('') }
  } finally {
    stdout.mockRestore()
    stderr.mockRestore()
  }
}

/**
 * The one line of JSON `--json` printed, parsed.
 * @param printed - What the command printed.
 * @returns The JSON.
 */
const json = (printed: Printed): unknown => {
  expect(printed.stdout.split('\n')).toHaveLength(2)
  return JSON.parse(printed.stdout)
}

describe('blender-cli', () => {
  it('gui stop on a port with no session it started closes nothing', async () => {
    const port = await freePort()
    const printed = await cli(['--json', 'gui', 'stop', '--port', String(port)])
    expect(json(printed)).toMatchObject({ operation: 'gui stop', data: { stopped: false, port } })
  })

  it('help prints the usage and exits 0', async () => {
    const printed = await cli(['help'])
    expect(printed.code).toBe(0)
    expect(printed.stdout).toMatch(/^usage: blender-cli/u)
  })

  it('--json prints the result as one line of JSON', async () => {
    const printed = await cli(['--json', 'run', 'make.py'])
    expect(printed.code).toBe(0)
    expect(json(printed)).toMatchObject({ ok: true, operation: 'run', data: { exitCode: 0 } })
  })

  it('a check runs under its own name, printing its output, then what it took', async () => {
    const printed = await cli(['selftest', '--keep', 'out'])
    expect(printed.code).toBe(0)
    expect(printed.stdout).toMatch(/^ARGS: -b .* -- \{"keep":"out"\}\n$/u)
    expect(printed.stderr).toMatch(/^blender-cli selftest: exit 0 /u)
  })

  it('a failing run exits 1 with its error', async () => {
    const printed = await cli(['run', 'fail.py'])
    expect(printed.code).toBe(1)
    expect(printed.stderr).toMatch(/^error BLENDER_FAILED: /mu)
  })

  it('a command line that does not parse fails INVALID_ARGUMENT, in JSON when --json is first', async () => {
    const printed = await cli(['--json', 'bake'])
    expect(printed.code).toBe(1)
    expect(json(printed)).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } })
  })

  it('a failure with no run output prints its error on stderr and leaves stdout empty', async () => {
    const printed = await cli(['bake'])
    expect(printed.code).toBe(1)
    expect(printed.stdout).toBe('')
    expect(printed.stderr).toMatch(/^error INVALID_ARGUMENT: /u)
  })

  it('doctor reports the Blender a run would get', async () => {
    const printed = await cli(['--json', 'doctor'])
    expect(json(printed)).toMatchObject({ ok: true, data: { blender: { version: '5.1.1' } } })
  })

  it('doctor with Blender missing exits 1, printing the commands that install it', async () => {
    const base = session(fakeBlender())
    const s: Session = {
      ...base,
      platform: 'darwin',
      env: { ...base.env, BLENDER: '/nonexistent/blender' },
    }
    const printed = await cli(['doctor'], s)
    expect(printed.code).toBe(1)
    expect(printed.stderr).toMatch(/^error BLENDER_NOT_FOUND: .* Install it with `brew install /u)
  })

  it('a job starts, is waited on, and its status and cancel give its row', async () => {
    const s = session(fakeBlender())
    const started = jobStarted.parse(
      json(await cli(['--json', 'job', 'start', 'run', 'job.py'], s)),
    )
    const id = started.data.jobId
    expect((await cli(['job', 'wait', id], s)).stderr).toMatch(
      new RegExp(`\\njob ${id} \\(blender-cli run\\): passed\\n$`, 'u'),
    )
    expect(json(await cli(['--json', 'job', 'status'], s))).toMatchObject({
      data: [{ id, state: 'passed' }],
    })
    expect(json(await cli(['--json', 'job', 'cancel', id], s))).toMatchObject({
      data: { id, state: 'passed' },
    })
  })

  it('run as a command, exits with its result: 1 for a command line that does not parse', async () => {
    const s = session(fakeBlender())
    const command = Bun.spawn(
      [process.execPath, join(import.meta.dirname, '../src/cli.ts'), '--json', 'bake'],
      { cwd: s.cwd, env: s.env, stdout: 'pipe', stderr: 'ignore' },
    )
    expect(await command.exited).toBe(1)
    expect(JSON.parse(await new Response(command.stdout).text())).toMatchObject({
      ok: false,
      error: { code: 'INVALID_ARGUMENT' },
    })
  })
})
