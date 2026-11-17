import { availableParallelism } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, test } from 'vitest'

import { runToolCheck, runToolFix, toolChecks, toolFixes } from '../src/core/analysis.ts'
import { packageRoot, toolBin, toolRoot } from '../src/core/config.ts'
import { atomicJson, readJson, ToolError } from '../src/core/context.ts'
import { renderSteps } from '../src/core/render.ts'
import { fixture } from './fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})
function setup(files: Readonly<Record<string, string>>) {
  const f = fixture(files)
  fixtures.push(f)
  return f
}

test('typed Oxlint rejects unsafe boundaries and unhandled promises', () => {
  const f = setup({
    'entry.ts': 'const unsafe: any = JSON.parse("{}"); unsafe.call(); Promise.resolve(1);\n',
    'tsconfig.json': JSON.stringify({
      compilerOptions: { strict: true, target: 'ESNext', noEmit: true },
      include: ['entry.ts'],
    }),
  })
  const child = Bun.spawnSync(
    [
      toolBin('oxlint'),
      '--config',
      join(packageRoot, '.oxlintrc.json'),
      '--tsconfig',
      join(f.ws.root, 'tsconfig.json'),
      '--format',
      'json',
      join(f.ws.root, 'entry.ts'),
    ],
    {
      cwd: f.ws.root,
      env: {
        ...process.env,
        PATH: `${join(packageRoot, 'node_modules/.bin')}:${process.env['PATH'] ?? ''}`,
      },
    },
  )
  expect(child.exitCode).not.toBe(0)
  const output = child.stdout.toString()
  expect(output).toContain('no-explicit-any')
  expect(output).toContain('no-floating-promises')
  expect(output).toContain('no-unsafe-call')
})

/** Fallow's verdict on the fixture, under the fixture's own copy of the config. */
function analyze(root: string) {
  return Bun.spawnSync(
    [
      toolBin('fallow'),
      '--root',
      root,
      '--config',
      join(root, '.fallowrc.json'),
      '--format',
      'json',
      '--ci',
    ],
    { cwd: root },
  )
}

/** A dead file, a cycle, a duplicated body and a complex function, all reached from entry.ts. */
function writeFindings(f: Readonly<ReturnType<typeof fixture>>): void {
  f.write('dead.ts', 'export const unused = 1\n')
  f.write('a.ts', 'import { b } from "./b.ts"; export function a() { return b() }\n')
  f.write('b.ts', 'import { a } from "./a.ts"; export function b() { return a() }\n')
  const duplicate = Array.from({ length: 40 }, (_, i) => `value += ${i};`).join('\n')
  for (const name of ['first', 'second'])
    f.write(
      `${name}.ts`,
      `export function ${name}(value: number) {\n${duplicate}\nreturn value\n}\n`,
    )
  const branches = Array.from({ length: 25 }, (_, i) => `if (value === ${i}) return ${i};`).join(
    '\n',
  )
  f.write(
    'entry.ts',
    `import { a } from './a.ts'; import { first } from './first.ts'; import { second } from './second.ts'; function complex(value: number) { ${branches} return 0 }; console.log(a(), first(1), second(complex(1)))\n`,
  )
}

test('Fallow fails dead files, cycles, complexity and duplication without a baseline', () => {
  const f = setup({ 'entry.ts': 'console.log("clean")\n' })
  const base = readJson<{ rules?: Record<string, string>; health?: Record<string, unknown> }>(
    join(packageRoot, '.fallowrc.json'),
  )
  // The fixture has no tests, so it has no coverage to read, and the coverage-gaps rule, where the
  // config sets it, stays off here.
  const { coverage: _coverage, ...health } = base.health ?? {}
  atomicJson(join(f.ws.root, '.fallowrc.json'), {
    ...base,
    health,
    entry: ['entry.ts'],
    ignoreExports: [],
    ignoreDependencies: [],
    rules: { ...base.rules, 'coverage-gaps': 'off' },
  })
  const clean = analyze(f.ws.root)
  expect(clean.exitCode, clean.stderr.toString()).toBe(0)
  writeFindings(f)
  const bad = analyze(f.ws.root)
  expect(bad.exitCode).not.toBe(0)
  const report = JSON.parse(bad.stdout.toString()) as {
    check: { unused_files: unknown[]; circular_dependencies: unknown[] }
    health: { findings: unknown[] }
    dupes: { clone_groups: unknown[] }
  }
  expect(report.check.unused_files.length).toBeGreaterThan(0)
  expect(report.check.circular_dependencies.length).toBeGreaterThan(0)
  expect(report.health.findings.length).toBeGreaterThan(0)
  expect(report.dupes.clone_groups.length).toBeGreaterThan(0)
})

function context(f: Readonly<ReturnType<typeof fixture>>) {
  return { ws: f.ws, env: process.env, signal: new AbortController().signal }
}

test('the tool checks default to the toolkit, and a typescript policy points them at the game', () => {
  const plain = setup({})
  const defaults = toolChecks(context(plain))
  expect(defaults.map((check) => check.step)).toEqual([
    'tool_tests',
    'tool_lint',
    'tool_types',
    'tool_health',
  ])
  // The gate runs the tool tests beside Godot's, on the cores its slot pool leaves.
  expect(defaults[0]!.command.at(-1)).toMatch(/^--maxWorkers=\d+$/u)
  // A gate that runs no Godot (--no-godot) gives them every core.
  expect(toolChecks(context(plain), 'alone')[0]!.command.at(-1)).toBe(
    `--maxWorkers=${availableParallelism()}`,
  )
  expect(defaults[2]!.command).toContain(join(packageRoot, 'tsconfig.json'))
  expect(defaults[3]!.command).toContain(join(packageRoot, '.fallowrc.json'))
  const f = setup({ 'tsconfig.json': '{}', 'src/a.ts': '', 'lint/.fallowrc.json': '{}' })
  f.write(
    'godot-dev.json',
    JSON.stringify({
      version: 1,
      devShell: 'none',
      typescript: {
        project: 'tsconfig.json',
        sources: ['src'],
        fallowConfig: 'lint/.fallowrc.json',
        minHealthScore: 90,
      },
    }),
  )
  const checks = toolChecks(context(f))
  const score = checks.at(-1)!
  expect(score.step).toBe('tool_score')
  expect(score.cwd).toBe(join(f.ws.root, 'lint'))
  expect(score.command.slice(-2)).toEqual(['--min-score', '90'])
  expect(checks[1]!.command.slice(-2)).toEqual([toolRoot, join(f.ws.root, 'src')])
  const fixes = toolFixes(context(f))
  expect(fixes.map((fix) => fix.step)).toEqual(['fix_format', 'fix_lint', 'fix_health'])
  expect(fixes[2]!.command).toContain(join(f.ws.root, 'lint/.fallowrc.json'))
})

test("a tool check fails on its command's exit, leaving out Fallow's health metrics", async () => {
  const ctx = context(setup({}))
  const command = ['sh', '-c', 'echo "vital-signs: 1"; echo "unused-file: a.ts"; exit 1']
  const error = await runToolCheck(ctx, { step: 'tool_health', cwd: ctx.ws.root, command }).catch(
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(ToolError)
  const { output } = (error as ToolError).details as { output: string }
  expect(output).toContain('unused-file: a.ts')
  expect(output).not.toContain('vital-signs')
  const passed = { step: 'tool_lint', cwd: ctx.ws.root, command: ['sh', '-c', 'echo fine'] }
  expect(await runToolCheck(ctx, passed)).toMatchObject({ exitCode: 0 })
})

test('Fallow scores CRAP only from tool tests that all ran, and says when it does not', async () => {
  const f = setup({ '.fallowrc.json': '{ "rules": { "complexity-crap": "error" } }\n' })
  const ctx = context(f)
  const results = join(f.ws.root, '.tmp/checks/vitest.results.json')
  // `fallow config` prints the config Fallow resolves, so this is the config the check runs with.
  const check = {
    step: 'tool_health',
    cwd: f.ws.root,
    command: [toolBin('fallow'), 'config', '--root', f.ws.root, '--config', '.fallowrc.json'],
    testResults: results,
  }
  const crap = (output: string) =>
    (JSON.parse(output.slice(output.indexOf('{'))) as { rules: Record<string, string> }).rules[
      'complexity-crap'
    ]
  f.write('.tmp/checks/vitest.results.json', JSON.stringify({ numPendingTests: 0 }))
  const ran = (await runToolCheck(ctx, check)) as { output: string; note?: string }
  expect(crap(ran.output)).toBe('error')
  expect(ran.note).toBeUndefined()
  // As on a machine with no user namespaces: the engine tests skip, and the code only they
  // cover would score 0% coverage.
  f.write('.tmp/checks/vitest.results.json', JSON.stringify({ numPendingTests: 26 }))
  const skipped = (await runToolCheck(ctx, check)) as { output: string; note?: string }
  expect(crap(skipped.output)).toBe('off')
  expect(renderSteps([{ step: 'tool_health', ok: true, data: skipped }])).toBe(
    'ok    tool_health  CRAP off: 26 tool tests skipped, so the code only they cover has no coverage',
  )
  // A check that names no config gets one with CRAP off, its command otherwise as it was.
  const bare = { ...check, command: check.command.slice(0, -2) }
  expect(crap(((await runToolCheck(ctx, bare)) as { output: string }).output)).toBe('off')
  // The gate's tool tests write the report its health check reads.
  const [tests, , , health] = toolChecks(context(setup({})))
  expect(tests!.command).toContain(`--outputFile.json=${(health as typeof check).testResults}`)
})

test('a tool fix passes whatever its exit, reporting it', async () => {
  const ctx = context(setup({}))
  const fix = { step: 'fix_lint', cwd: ctx.ws.root, command: ['sh', '-c', 'exit 3'] }
  expect(await runToolFix(ctx, fix)).toEqual({ command: fix.command, exitCode: 3, changed: [] })
})

test('a tool fix names the sources it rewrote', async () => {
  const f = setup({
    'src/a.ts': 'export const a = 1\n',
    'src/b.ts': 'export const b = 1\n',
    'tsconfig.json': '{}',
  })
  f.write(
    'godot-dev.json',
    JSON.stringify({
      version: 1,
      devShell: 'none',
      typescript: { project: 'tsconfig.json', sources: ['src'] },
    }),
  )
  const ctx = context(f)
  const command = ['sh', '-c', 'echo "const c = 2" >> src/b.ts']
  const report = await runToolFix(ctx, { step: 'fix_lint', cwd: f.ws.root, command })
  expect(report.changed).toEqual(['src/b.ts'])
  expect(renderSteps([{ step: 'fix_lint', ok: true, data: report }])).toBe(
    'ok    fix_lint  changed src/b.ts',
  )
})
