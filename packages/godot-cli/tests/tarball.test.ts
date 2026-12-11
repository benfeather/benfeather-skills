import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { entryPoints } from '../src/entry-point.ts'

/** A started job's printed result, which names the job. */
const jobStarted = z.object({ data: z.object({ jobId: z.string() }) })

/** This package's folder, which `bun pm pack` packs unless PACKED_TARBALL names a tarball packed already. */
const PACKAGE = join(import.meta.dirname, '..')

const NAME = '@benfeather/godot-cli'

/** A project extension: one operation run in the CLI's process, and one in a detached job. */
const EXTENSION = `import { define, z } from 'godot-cli'
define({
  name: 'fixture shout',
  description: 'Extension fixture',
  schema: z.object({ text: z.string() }).strict(),
  handler: (_ctx, input) => input.text.toUpperCase(),
})
define({
  name: 'fixture sweep',
  description: 'Extension fixture: a job',
  schema: z.object({}).strict(),
  job: true,
  exclusive: false,
  handler: () => 'swept',
})
`

/**
 * Type-level checks on the installed declarations, which the project type-checks but never loads.
 * An untyped `define` would leave the handler's input `any`, so the expected error would not come.
 */
const TYPED_EXTENSION = `import { define, defineVerifyStep, requireSuccess, run, z } from 'godot-cli'
define({
  name: 'fixture count',
  description: 'Typed fixture',
  schema: z.object({ count: z.number() }).strict(),
  // @ts-expect-error -- count is a number, which has no toUpperCase
  handler: (_ctx, input) => input.count.toUpperCase(),
})
defineVerifyStep({
  name: 'fixture_step',
  when: ['**/*.ts'],
  run: async (ctx) => {
    requireSuccess(await run(['true'], { cwd: ctx.ws.root }))
  },
})
`

/** A strict project config, as an extension's project (pests-included) type-checks with. */
const TSCONFIG = {
  compilerOptions: {
    allowImportingTsExtensions: true,
    exactOptionalPropertyTypes: true,
    module: 'Preserve',
    moduleResolution: 'Bundler',
    noEmit: true,
    noUncheckedIndexedAccess: true,
    strict: true,
    target: 'ESNext',
    types: ['bun'],
    verbatimModuleSyntax: true,
  },
  include: ['*.ts'],
}

/** A package's manifest, for its version. */
const manifestVersion = z.object({ version: z.string() })

/**
 * The version of `name` this package builds against, so the project type-checks with the same one.
 *
 * @param name - A package this one depends on.
 * @returns Its installed version.
 */
async function installedVersion(name: string): Promise<string> {
  const manifest = Bun.resolveSync(`${name}/package.json`, PACKAGE)
  return manifestVersion.parse(await Bun.file(manifest).json()).version
}

/** What a command left behind. */
interface Ran {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

let scratch = ''
let project = ''
let installed = ''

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
 * Runs the installed `godot-cli --json` in the scratch project, with engine state, config, a cache
 * and a home of the scratch folder's own.
 *
 * @param args - Its arguments after `--json`.
 * @returns What it printed, parsed, and its exit code.
 */
async function godotCli(...args: string[]): Promise<{ exitCode: number; result: unknown }> {
  const { exitCode, stdout, stderr } = await run(
    [join(project, 'node_modules', '.bin', 'godot-cli'), '--json', ...args],
    project,
    {
      PATH: Bun.env['PATH'],
      // A Godot that only answers --version: doctor fails without one, and none of these runs one
      GODOT: join(scratch, 'godot'),
      HOME: join(scratch, 'home'),
      TMPDIR: tmpdir(),
      ENGINE_RUNTIME_STATE_DIR: join(scratch, 'state'),
      XDG_CACHE_HOME: join(scratch, 'cache'),
      XDG_CONFIG_HOME: join(scratch, 'config'),
      XDG_STATE_HOME: join(scratch, 'state'),
    },
  )
  if (stdout === '') throw new Error(`godot-cli ${args.join(' ')} printed nothing: ${stderr}`)
  return { exitCode, result: JSON.parse(stdout) }
}

/**
 * The GDScript files under `folder`, by their path in it, but its tests.
 *
 * @param folder - A gd/ folder.
 * @returns Their paths, sorted.
 */
async function gdscript(folder: string): Promise<string[]> {
  const paths = await readdir(folder, { recursive: true })
  return paths.filter((path) => path.endsWith('.gd') && !path.startsWith('tests/')).toSorted()
}

beforeAll(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), 'godot-cli-tarball-')))
  project = join(scratch, 'project')
  await Promise.all(
    ['project', 'home', 'state', 'cache', 'config'].map((dir) => mkdir(join(scratch, dir))),
  )
  const tarball =
    Bun.env['PACKED_TARBALL'] ??
    (await mustRun(['bun', 'pm', 'pack', '--quiet', '--destination', scratch], PACKAGE))
      .split('\n')
      .at(-1) ??
    ''
  const manifest = {
    name: 'scratch',
    private: true,
    devDependencies: {
      [NAME]: `file:${tarball}`,
      typescript: await installedVersion('typescript'),
      '@types/bun': await installedVersion('@types/bun'),
    },
  }
  await writeFile(join(project, 'package.json'), JSON.stringify(manifest))
  await writeFile(join(project, 'project.godot'), '[application]\nconfig/name="scratch"\n')
  await writeFile(join(project, 'extension.ts'), EXTENSION)
  await writeFile(join(project, 'typed.ts'), TYPED_EXTENSION)
  await writeFile(join(project, 'tsconfig.json'), JSON.stringify(TSCONFIG))
  // The editor toolkit godot-cli's MCP extension extends, so `mcp addon` installs the extension.
  await mkdir(join(project, 'addons', 'godot_mcp_toolkit'), { recursive: true })
  const extensions = ['extension.ts', 'godot-cli/merge']
  await writeFile(join(project, 'godot-cli.json'), JSON.stringify({ devShell: 'none', extensions }))
  await writeFile(join(scratch, 'godot'), '#!/bin/sh\necho 4.7.0.stable\n', { mode: 0o755 })
  await mustRun(['bun', 'install', '--silent'], project)
  installed = await realpath(join(project, 'node_modules', NAME))
}, 60_000)

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true })
})

describe('the packed tarball, installed in a project outside this repo', () => {
  it('installs godot-cli as the bundled entry point in dist/, with every other entry beside it', async () => {
    expect(await realpath(join(project, 'node_modules', '.bin', 'godot-cli'))).toBe(
      join(installed, 'dist', 'cli.js'),
    )
    const built = await Promise.all(
      entryPoints.map((entry) => Bun.file(join(installed, 'dist', `${entry}.js`)).exists()),
    )
    expect(entryPoints.filter((_, i) => built[i] !== true)).toEqual([])
  })

  it('doctor runs from the installed package', async () => {
    const { exitCode, result } = await godotCli('doctor')
    expect(result).toMatchObject({ ok: true, data: { workspace: { root: project } } })
    expect(exitCode).toBe(0)
  })

  it('ships the GDScript and the schema, and installs the editor extension from them', async () => {
    expect(await gdscript(join(installed, 'gd'))).toEqual(await gdscript(join(PACKAGE, 'gd')))
    const schema = 'project.schema.json'
    expect(await readFile(join(installed, schema), 'utf8')).toBe(
      await readFile(join(PACKAGE, schema), 'utf8'),
    )
    const { result } = await godotCli('mcp', 'addon', '--extension-only')
    expect(result).toMatchObject({ ok: true, data: { health: { standing: 'current' } } })
  })

  it("runs a project's extension and a shipped one against the installed tool's registry", async () => {
    const shout = await godotCli('fixture', 'shout', '--text', 'earwig')
    expect(shout.result).toMatchObject({ ok: true, data: 'EARWIG' })
    const help = await godotCli('help')
    expect(JSON.stringify(help.result)).toContain('merge check')
  })

  it("type-checks a project's extensions strictly against the installed package's declarations", async () => {
    // Loading the extensions links node_modules/godot-cli to dist/extension.js, which they import.
    await godotCli('help')
    const checked = await run(
      [join(project, 'node_modules', '.bin', 'tsc'), '--pretty', 'false'],
      project,
    )
    expect(checked.stdout).toBe('')
    expect(checked.exitCode).toBe(0)
  })

  it("runs a job in the bundle's job worker", async () => {
    const started = await godotCli('job', 'start', 'fixture sweep')
    expect(started).toMatchObject({ exitCode: 0, result: { data: { jobId: expect.any(String) } } })
    const { data } = jobStarted.parse(started.result)
    const settled = await godotCli('job', 'wait', data.jobId, '--timeout', '20')
    expect(settled.result).toMatchObject({
      ok: true,
      data: { state: 'passed', result: { data: 'swept' } },
    })
  })

  it("starts each worker's own code from its dist/ entry, which refuses to run without its arguments", async () => {
    const workers = entryPoints.filter((entry) => entry.startsWith('workers/'))
    const ran = await Promise.all(
      workers.map(async (entry) => {
        const { exitCode } = await run(['bun', join(installed, 'dist', `${entry}.js`)], project)
        return { entry, exitCode }
      }),
    )
    expect(ran.filter(({ exitCode }) => exitCode === 0)).toEqual([])
  })
})
