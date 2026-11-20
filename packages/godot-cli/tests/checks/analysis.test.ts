import { chmodSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'

import { ToolError } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import {
  missingProjectBins,
  runToolCheck,
  runToolFix,
  toolChecks,
  toolFixes,
} from '../../src/checks/analysis.ts'
import { renderSteps } from '../../src/core/render.ts'
import { fixture, defined } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})
function setup(files: Readonly<Record<string, string>>) {
  const f = fixture(files)
  fixtures.push(f)
  return f
}

function context(f: Readonly<ReturnType<typeof fixture>>) {
  return { ws: f.ws, env: process.env, signal: new AbortController().signal }
}

it("the tool checks run on the project's own TypeScript with its own tools, and only with a typescript block", () => {
  expect(toolChecks(context(setup({})))).toEqual([])
  expect(toolFixes(context(setup({})))).toEqual([])
  const f = setup({ 'tsconfig.json': '{}', 'src/a.ts': '', 'lint/.fallowrc.json': '{}' })
  f.write('node_modules/.bin/oxlint', '')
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
  expect(checks.map((check) => check.step)).toEqual([
    'tool_tests',
    'tool_lint',
    'tool_types',
    'tool_health',
    'tool_score',
  ])
  // The gate runs the extension tests beside Godot's, on the cores its slot pool leaves.
  expect(defined(checks[0]).command.at(-1)).toMatch(/^--maxWorkers=\d+$/u)
  // A gate that runs no Godot (--no-godot) gives them every core.
  expect(defined(toolChecks(context(f), 'alone')[0]).command.at(-1)).toBe(
    `--maxWorkers=${availableParallelism()}`,
  )
  // The project's own tools, never whatever PATH finds.
  expect(defined(checks[1]).command[0]).toBe(join(f.ws.root, 'node_modules/.bin/oxlint'))
  expect(defined(checks[1]).command.at(-1)).toBe(join(f.ws.root, 'src'))
  expect(defined(checks[2]).command).toEqual([
    join(f.ws.root, 'node_modules/.bin/tsc'),
    '--noEmit',
    '-p',
    join(f.ws.root, 'tsconfig.json'),
  ])
  const score = defined(checks.at(-1))
  expect(score.cwd).toBe(join(f.ws.root, 'lint'))
  expect(score.command.slice(-2)).toEqual(['--min-score', '90'])
  const fixes = toolFixes(context(f))
  expect(fixes.map((fix) => fix.step)).toEqual(['fix_format', 'fix_lint', 'fix_health'])
  expect(defined(fixes[2]).command).toContain(join(f.ws.root, 'lint/.fallowrc.json'))
  // Its tests write the report its health check reads.
  expect(defined(checks[0]).command).toContain(
    `--outputFile.json=${defined(checks[3]).testResults}`,
  )
})

it('a tool check or fix whose tool the checkout has not installed fails, naming it and the fix', async () => {
  // A fresh worktree: the project locks its packages, but nothing installed them.
  const f = setup({ 'bun.lock': '{}', 'tsconfig.json': '{}', 'src/a.ts': '' })
  f.write(
    'godot-dev.json',
    JSON.stringify({
      version: 1,
      devShell: 'none',
      typescript: { project: 'tsconfig.json', sources: ['src'] },
    }),
  )
  const ctx = context(f)
  const lint = defined(toolChecks(ctx).find((check) => check.step === 'tool_lint'))
  const error = await runToolCheck(ctx, lint).catch((e: unknown) => e)
  expect(error).toBeInstanceOf(ToolError)
  expect(error).toMatchObject({ code: 'PROJECT_PACKAGES_MISSING' })
  expect((error as ToolError).message).toContain('oxlint')
  expect((error as ToolError).message).toContain('godot-dev setup')
  const fix = await runToolFix(ctx, defined(toolFixes(ctx)[0])).catch((e: unknown) => e)
  expect(fix).toMatchObject({ code: 'PROJECT_PACKAGES_MISSING' })
  expect(missingProjectBins(ctx)).toContain('oxlint')
  // Once installed, the tool runs and is no longer missing.
  f.write('node_modules/.bin/oxlint', `#!${defined(Bun.which('sh'), 'sh')}\n`)
  chmodSync(join(f.ws.root, 'node_modules/.bin/oxlint'), 0o755)
  expect(await runToolCheck(ctx, lint)).toMatchObject({ exitCode: 0 })
  expect(missingProjectBins(ctx)).not.toContain('oxlint')
})

it("a tool check fails on its command's exit, leaving out Fallow's health metrics", async () => {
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

it('Fallow scores CRAP only from tool tests that all ran, and says when it does not', async () => {
  const f = setup({ '.fallowrc.json': '{ "rules": { "complexity-crap": "error" } }\n' })
  const ctx = context(f)
  const results = join(f.ws.root, '.tmp/checks/vitest.results.json')
  // A fake Fallow printing the config it is given, so this is the config the check runs with.
  const check = {
    step: 'tool_health',
    cwd: f.ws.root,
    command: ['sh', '-c', 'cat "$2"', 'fallow', '--config', '.fallowrc.json'],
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
})

it('a tool fix passes whatever its exit, reporting it', async () => {
  const ctx = context(setup({}))
  const fix = { step: 'fix_lint', cwd: ctx.ws.root, command: ['sh', '-c', 'exit 3'] }
  expect(await runToolFix(ctx, fix)).toEqual({ command: fix.command, exitCode: 3, changed: [] })
})

it('a tool fix names the sources it rewrote', async () => {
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
