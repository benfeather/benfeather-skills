import { existsSync, readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { delimiter, dirname, join, relative, resolve } from 'node:path'

import { config, packageRoot, toolBin, toolRoot } from './config.ts'
import { atomicJson, localPath, readJson } from './context.ts'
import type { Context } from './operations.ts'
import { requireSuccess, run } from './process.ts'
import { poolSize } from './slot-pool.ts'

export interface ToolCheck {
  readonly step: string
  readonly command: readonly string[]
  readonly cwd: string
  readonly timeoutMs?: number
  /**
   * Vitest's JSON report of the tool tests. When it counts a skipped test (one whose capability,
   * such as user namespaces, the machine lacks), Fallow runs with CRAP off: the code only that test
   * covers would score 0% coverage and fail maxCrap.
   */
  readonly testResults?: string
}

const testResults = join(packageRoot, '.tmp/checks/vitest.results.json')

function toolPaths(ctx: Context) {
  const policy = config(ctx.ws).typescript
  return {
    policy,
    project: policy ? localPath(ctx.ws, policy.project, true) : join(packageRoot, 'tsconfig.json'),
    fallowConfig:
      policy?.fallowConfig !== undefined && policy.fallowConfig !== ''
        ? localPath(ctx.ws, policy.fallowConfig, true)
        : join(packageRoot, '.fallowrc.json'),
    sources: [toolRoot, ...(policy?.sources ?? []).map((path) => localPath(ctx.ws, path, true))],
  }
}

function oxlint(ctx: Context, ...flags: readonly string[]): string[] {
  const { project, sources } = toolPaths(ctx)
  const rc = join(packageRoot, '.oxlintrc.json')
  return [toolBin('oxlint'), '--config', rc, '--tsconfig', project, ...flags, ...sources]
}

/**
 * The tool tests (with coverage, so Fallow scores CRAP from it), then lint, types and Fallow's
 * findings and health score. The tests run first: Fallow reads their coverage from the file its
 * config names (health.coverage), as editors running Fallow do.
 */
export function toolChecks(ctx: Context, beside: 'godot' | 'alone' = 'godot'): ToolCheck[] {
  const { policy, project, fallowConfig } = toolPaths(ctx)
  const fallow = [toolBin('fallow'), '--root', dirname(fallowConfig), '--config', fallowConfig]
  return [
    {
      step: 'tool_tests',
      cwd: packageRoot,
      // Through Bun, not the Node shebang: the toolkit calls Bun's APIs. The gate runs them while
      // Godot imports and loads the project, so they keep to the cores the Godot slot pool leaves;
      // a gate that runs no Godot (--no-godot) gives them every core.
      command: [
        'bun',
        '--bun',
        toolBin('vitest'),
        'run',
        '--coverage',
        '--reporter=default',
        '--reporter=json',
        `--outputFile.json=${testResults}`,
        `--maxWorkers=${beside === 'alone' ? availableParallelism() : Math.max(2, availableParallelism() - poolSize(ctx.ws).size)}`,
      ],
      timeoutMs: 300000,
    },
    { step: 'tool_lint', cwd: packageRoot, command: oxlint(ctx, '--deny-warnings') },
    { step: 'tool_types', cwd: packageRoot, command: [toolBin('tsc'), '--noEmit', '-p', project] },
    {
      step: 'tool_health',
      cwd: dirname(fallowConfig),
      command: [...fallow, '--ci', '--format', 'compact'],
      testResults,
    },
    ...(policy?.minHealthScore === undefined
      ? []
      : [
          {
            step: 'tool_score',
            cwd: dirname(fallowConfig),
            command: [
              ...fallow.slice(0, 1),
              'health',
              ...fallow.slice(1),
              '--min-score',
              String(policy.minHealthScore),
            ],
          },
        ]),
  ]
}

/** What `check tools` fixes before it checks: formatting, Oxlint's fixes and Fallow's. */
export function toolFixes(ctx: Context): ToolCheck[] {
  const { fallowConfig, sources } = toolPaths(ctx)
  return [
    { step: 'fix_format', cwd: packageRoot, command: [toolBin('oxfmt'), ...sources] },
    { step: 'fix_lint', cwd: packageRoot, command: oxlint(ctx, '--fix') },
    {
      step: 'fix_health',
      cwd: dirname(fallowConfig),
      command: [
        toolBin('fallow'),
        'fix',
        '--root',
        dirname(fallowConfig),
        '--config',
        fallowConfig,
        '--yes',
        '--no-create-config',
      ],
    },
  ]
}

// Fallow's compact report ends in health metrics that bury its findings; the log keeps them all.
const fallowMetrics =
  /^(?:vital-signs|cyclomatic-population|file-score|hotspot|refactoring-target|change-coupling):/u

function runTool(ctx: Context, check: ToolCheck) {
  return run([...check.command], {
    cwd: check.cwd,
    env: {
      ...ctx.env,
      PATH: `${join(packageRoot, 'node_modules/.bin')}${delimiter}${ctx.env['PATH'] ?? ''}`,
    },
    signal: ctx.signal,
    ...(ctx.job ? { log: ctx.job.log(check.step) } : {}),
    timeoutMs: check.timeoutMs ?? 120000,
  })
}

/** How many tests the report at `path` skipped; none when there is no report. */
function skippedTests(path: string | undefined): number {
  if (path === undefined || !existsSync(path)) return 0
  return readJson<{ numPendingTests?: number }>(path).numPendingTests ?? 0
}

/** The check with its Fallow config (or none) swapped for one extending it with CRAP off. */
function withoutCrap(check: Readonly<ToolCheck>, report: string): ToolCheck {
  const at = check.command.indexOf('--config')
  const derived = join(dirname(report), 'fallow.without-crap.json')
  const base =
    at === -1 ? [] : [relative(dirname(derived), resolve(check.cwd, check.command[at + 1]!))]
  atomicJson(derived, { extends: base, rules: { 'complexity-crap': 'off' } })
  const command =
    at === -1 ? [...check.command, '--config', derived] : check.command.with(at + 1, derived)
  return { ...check, command }
}

export async function runToolCheck(ctx: Context, check: ToolCheck): Promise<unknown> {
  const skipped = skippedTests(check.testResults)
  const ran = skipped > 0 ? withoutCrap(check, check.testResults!) : check
  const result = await runTool(ctx, ran)
  if (check.step !== 'tool_health') return requireSuccess(result)
  const output = result.output
    .split('\n')
    .filter((line) => !fallowMetrics.test(line))
    .join('\n')
  const note = `CRAP off: ${skipped} tool tests skipped, so the code only they cover has no coverage`
  return { ...requireSuccess({ ...result, output }), ...(skipped > 0 ? { note } : {}) }
}

/** Each TypeScript source's content hash, keyed by its path relative to the checkout. */
function sourceHashes(ctx: Context): Map<string, bigint | number> {
  const hashes = new Map<string, bigint | number>()
  for (const root of toolPaths(ctx).sources) {
    if (!existsSync(root)) continue
    for (const path of new Bun.Glob('**/*.ts').scanSync({ cwd: root, absolute: true }))
      hashes.set(relative(ctx.ws.root, path), Bun.hash(readFileSync(path)))
  }
  return hashes
}

/**
 * A fix that leaves findings it can't fix still passes: the checks after it report them. It names
 * the files it rewrote, since Fallow's fixes remove exports and code an agent may still mean to
 * use.
 */
export async function runToolFix(ctx: Context, fix: ToolCheck): Promise<ToolFixReport> {
  const before = sourceHashes(ctx)
  const result = await runTool(ctx, fix)
  const after = sourceHashes(ctx)
  const changed = [...new Set([...before.keys(), ...after.keys()])]
    .filter((path) => before.get(path) !== after.get(path))
    .toSorted()
  return { command: fix.command, exitCode: result.exitCode, changed }
}

export interface ToolFixReport {
  readonly command: readonly string[]
  readonly exitCode: number
  readonly changed: readonly string[]
}
