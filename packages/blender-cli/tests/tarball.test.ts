import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { fakeBlender, freePort } from './fake.ts'

/** A started job's printed result, which names the job. */
const jobStarted = z.object({ data: z.object({ jobId: z.string() }) })

/** This package's folder, which `bun pm pack` packs unless PACKED_TARBALL names a tarball packed already. */
const PACKAGE = join(import.meta.dirname, '..')

const NAME = '@benfeather/blender-cli'

/** What a command left behind. */
interface Ran {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

let scratch = ''
let project = ''
let installed = ''
let blender = ''
let guiPort = 0

/**
 * Runs `command` in `cwd` to its end.
 *
 * @param command - The program and its arguments.
 * @param cwd - Where it runs.
 * @param env - Its whole environment.
 * @returns Its exit code and output.
 */
async function run(
  command: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string | undefined>> = Bun.env,
): Promise<Ran> {
  const child = Bun.spawn([...command], { cwd, env, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { exitCode, stdout, stderr }
}

/**
 * Runs `command` and fails the test when it fails.
 *
 * @param command - The program and its arguments.
 * @param cwd - Where it runs.
 * @returns Its stdout, trimmed.
 */
async function mustRun(command: readonly string[], cwd: string): Promise<string> {
  const { exitCode, stdout, stderr } = await run(command, cwd)
  if (exitCode !== 0) throw new Error(`${command.join(' ')} exited ${exitCode}: ${stderr}`)
  return stdout.trim()
}

/**
 * Runs the installed `blender-cli --json` in the scratch project, with the stand-in Blender, and
 * slot pools, a cache and a home of the scratch folder's own.
 *
 * @param args - Its arguments after `--json`.
 * @returns What it printed, parsed, and its exit code.
 */
async function blenderCli(...args: string[]): Promise<{ exitCode: number; result: unknown }> {
  const { exitCode, stdout, stderr } = await run(
    [join(project, 'node_modules', '.bin', 'blender-cli'), '--json', ...args],
    project,
    {
      PATH: `${dirname(blender)}:${Bun.env['PATH'] ?? ''}`,
      HOME: join(scratch, 'home'),
      TMPDIR: tmpdir(),
      BLENDER: blender,
      BLENDER_CLI_MEMORY_FLOOR_GB: '0',
      BLENDER_CLI_GUI_MEMORY_GB: '1',
      FAKE_GUI_MODE: 'listen',
      ENGINE_RUNTIME_GPU_SLOTS: '2',
      ENGINE_RUNTIME_STATE_DIR: join(scratch, 'slots'),
      XDG_CACHE_HOME: join(scratch, 'cache'),
    },
  )
  if (stdout === '') throw new Error(`blender-cli ${args.join(' ')} printed nothing: ${stderr}`)
  return { exitCode, result: JSON.parse(stdout) }
}

beforeAll(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), 'blender-cli-tarball-')))
  project = join(scratch, 'project')
  await Promise.all(['project', 'home', 'slots', 'cache'].map((dir) => mkdir(join(scratch, dir))))
  await mkdir(join(tmpdir(), 'blender-cli-tests'), { recursive: true })
  blender = fakeBlender()
  const tarball =
    Bun.env['PACKED_TARBALL'] ??
    (await mustRun(['bun', 'pm', 'pack', '--quiet', '--destination', scratch], PACKAGE))
      .split('\n')
      .at(-1) ??
    ''
  const manifest = { name: 'scratch', private: true, dependencies: { [NAME]: `file:${tarball}` } }
  await writeFile(join(project, 'package.json'), JSON.stringify(manifest))
  await mustRun(['bun', 'install', '--silent'], project)
  installed = await realpath(join(project, 'node_modules', NAME))
})

afterAll(async () => {
  if (guiPort !== 0) await blenderCli('gui', 'stop', '--port', String(guiPort))
  await rm(scratch, { recursive: true, force: true })
  await rm(dirname(blender), { recursive: true, force: true })
})

describe('the packed tarball, installed in a project outside this repo', () => {
  it('installs blender-cli as the bundled entry point in dist/', async () => {
    expect(await realpath(join(project, 'node_modules', '.bin', 'blender-cli'))).toBe(
      join(installed, 'dist', 'cli.js'),
    )
  })

  it('doctor finds Blender, and the Python shipped beside the bundle', async () => {
    const { exitCode, result } = await blenderCli('doctor')
    expect(result).toMatchObject({
      ok: true,
      data: { blender: { version: '5.1.1' }, python: join(installed, 'python') },
    })
    expect(exitCode).toBe(0)
    expect(await Bun.file(join(installed, 'python', 'blendkit', '__init__.py')).exists()).toBe(true)
  })

  it("runs a job in the bundle's job worker", async () => {
    await Bun.write(join(project, 'job.py'), '')
    const started = await blenderCli('job', 'start', 'run', 'job.py')
    expect(started).toMatchObject({ exitCode: 0, result: { data: { jobId: expect.any(String) } } })
    const { data } = jobStarted.parse(started.result)
    const settled = await blenderCli('job', 'wait', data.jobId, '--timeout', '20')
    expect(settled.result).toMatchObject({ ok: true, data: { state: 'passed' } })
  })

  it("starts and stops GUI Blender through the bundle's GUI supervisor", async () => {
    guiPort = await freePort()
    const port = String(guiPort)
    const started = await blenderCli('--timeout', '20', 'gui', '--port', port)
    expect(started.result).toMatchObject({ ok: true, data: { state: 'ready', owned: true } })
    const stopped = await blenderCli('gui', 'stop', '--port', port)
    expect(stopped.result).toMatchObject({ ok: true, data: { stopped: true } })
    guiPort = 0
  })
})
