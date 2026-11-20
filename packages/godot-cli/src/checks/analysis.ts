import { existsSync, readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { basename, delimiter, dirname, join, relative, resolve, sep } from 'node:path'

import { atomicJson, readJson, requireSuccess, run, ToolError } from 'dev-runtime'

import { config } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { godotPool } from '../core/engine-limits.ts'
import { present } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'

export interface ToolCheck {
  readonly step: string
  readonly command: readonly string[]
  readonly cwd: string
  readonly timeoutMs?: number
  /**
   * Vitest's JSON report of the extension tests. When it counts a skipped test (one whose
   * capability, such as user namespaces, the machine lacks), Fallow runs with CRAP off: the code
   * only that test covers would score 0% coverage and fail maxCrap.
   */
  readonly testResults?: string
}

function binDir(ctx: Context): string {
  return join(ctx.ws.root, 'node_modules/.bin')
}

/**
 * One of the project's own development tools, from its node_modules: never godot-dev's, nor one on
 * PATH, whose version the project's lockfile doesn't pin.
 */
function projectBin(ctx: Context, name: string): string {
  return join(binDir(ctx), name)
}

/** The project tools a command runs that the project's node_modules lacks, by name. */
function missingBins(ctx: Context, command: readonly string[]): string[] {
  const dir = binDir(ctx) + sep
  return command
    .filter((arg) => arg.startsWith(dir) && !existsSync(arg))
    .map((arg) => basename(arg))
}

/** The fix for a checkout whose project packages aren't installed, as a fresh worktree's aren't. */
export const installPackagesNext = 'Run godot-dev setup (or bun install --frozen-lockfile) here.'

/** Fails a check whose project tools aren't installed, naming them and the fix. */
function requireProjectBins(ctx: Context, check: Readonly<ToolCheck>): void {
  const missing = missingBins(ctx, check.command)
  if (missing.length > 0)
    throw new ToolError(
      'PROJECT_PACKAGES_MISSING',
      `${check.step} needs ${missing.join(', ')} from the project's node_modules, which lacks it. ${installPackagesNext}`,
      { missing, next: installPackagesNext },
    )
}

/**
 * The project's TypeScript policy (its extensions), with paths resolved; null when the profile has
 * no `typescript` block, and the project has no TypeScript of its own to check.
 */
function toolPaths(ctx: Context) {
  const policy = config(ctx.ws).typescript
  if (policy === undefined) return null
  return {
    policy,
    project: localPath(ctx.ws, policy.project, true),
    fallowConfig:
      policy.fallowConfig !== undefined && policy.fallowConfig !== ''
        ? localPath(ctx.ws, policy.fallowConfig, true)
        : null,
    sources: (policy.sources ?? []).map((path) => localPath(ctx.ws, path, true)),
    testResults: join(ctx.ws.root, '.tmp/checks/vitest.results.json'),
  }
}

function oxlint(ctx: Context, ...flags: readonly string[]): string[] {
  const { project, sources } = toolPaths(ctx) ?? { project: '', sources: [] }
  return [projectBin(ctx, 'oxlint'), '--tsconfig', project, ...flags, ...sources]
}

function fallowCommand(ctx: Context, fallowConfig: string): string[] {
  return [projectBin(ctx, 'fallow'), '--root', dirname(fallowConfig), '--config', fallowConfig]
}

/** Fallow's findings and, when the profile sets one, its minimum health score. */
function healthChecks(
  ctx: Context,
  fallowConfig: string,
  minHealthScore: number | undefined,
  testResults: string,
): ToolCheck[] {
  const fallow = fallowCommand(ctx, fallowConfig)
  const cwd = dirname(fallowConfig)
  const health = {
    step: 'tool_health',
    cwd,
    command: [...fallow, '--ci', '--format', 'compact'],
    testResults,
  }
  if (minHealthScore === undefined) return [health]
  const score = [
    ...fallow.slice(0, 1),
    'health',
    ...fallow.slice(1),
    '--min-score',
    String(minHealthScore),
  ]
  return [health, { step: 'tool_score', cwd, command: score }]
}

/**
 * The project's TypeScript checks, with its own tools: the extension tests (with coverage, so
 * Fallow scores CRAP from it), then lint, types and, with a Fallow config, Fallow's findings and
 * health score. None without a `typescript` block. The tests keep to the cores the Godot slot pool
 * leaves beside a gate that runs Godot.
 */
export function toolChecks(ctx: Context, beside: 'godot' | 'alone' = 'godot'): ToolCheck[] {
  const paths = toolPaths(ctx)
  if (paths === null) return []
  const { policy, project, fallowConfig, testResults } = paths
  const workers =
    beside === 'alone'
      ? availableParallelism()
      : Math.max(2, availableParallelism() - godotPool(ctx.ws).size)
  const root = ctx.ws.root
  return [
    {
      step: 'tool_tests',
      cwd: root,
      // Through Bun, not the Node shebang: extensions call Bun's APIs.
      command: [
        'bun',
        '--bun',
        projectBin(ctx, 'vitest'),
        'run',
        '--coverage',
        '--reporter=default',
        '--reporter=json',
        `--outputFile.json=${testResults}`,
        `--maxWorkers=${workers}`,
      ],
      timeoutMs: 300000,
    },
    { step: 'tool_lint', cwd: root, command: oxlint(ctx, '--deny-warnings') },
    { step: 'tool_types', cwd: root, command: [projectBin(ctx, 'tsc'), '--noEmit', '-p', project] },
    ...(fallowConfig === null
      ? []
      : healthChecks(ctx, fallowConfig, policy.minHealthScore, testResults)),
  ]
}

/** What `check tools` fixes before it checks: formatting, Oxlint's fixes and Fallow's. */
export function toolFixes(ctx: Context): ToolCheck[] {
  const paths = toolPaths(ctx)
  if (paths === null) return []
  const { fallowConfig, sources } = paths
  const root = ctx.ws.root
  return [
    { step: 'fix_format', cwd: root, command: [projectBin(ctx, 'oxfmt'), ...sources] },
    { step: 'fix_lint', cwd: root, command: oxlint(ctx, '--fix') },
    ...(fallowConfig === null
      ? []
      : [
          {
            step: 'fix_health',
            cwd: dirname(fallowConfig),
            command: [
              ...fallowCommand(ctx, fallowConfig).slice(0, 1),
              'fix',
              ...fallowCommand(ctx, fallowConfig).slice(1),
              '--yes',
              '--no-create-config',
            ],
          },
        ]),
  ]
}

// Fallow's compact report ends in health metrics that bury its findings; the log keeps them all.
const fallowMetrics =
  /^(?:vital-signs|cyclomatic-population|file-score|hotspot|refactoring-target|change-coupling):/u

/**
 * The project's own tools its TypeScript checks and fixes run that its node_modules lacks, by name;
 * none without a typescript block.
 */
export function missingProjectBins(ctx: Context): string[] {
  const commands = [...toolFixes(ctx), ...toolChecks(ctx)].map((check) => check.command)
  return [...new Set(commands.flatMap((command) => missingBins(ctx, command)))]
}

function runTool(ctx: Context, check: ToolCheck) {
  requireProjectBins(ctx, check)
  return run([...check.command], {
    cwd: check.cwd,
    env: { ...ctx.env, PATH: `${binDir(ctx)}${delimiter}${ctx.env['PATH'] ?? ''}` },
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
    at === -1
      ? []
      : [relative(dirname(derived), resolve(check.cwd, present(check.command[at + 1], 'a path')))]
  atomicJson(derived, { extends: base, rules: { 'complexity-crap': 'off' } })
  const command =
    at === -1 ? [...check.command, '--config', derived] : check.command.with(at + 1, derived)
  return { ...check, command }
}

export async function runToolCheck(ctx: Context, check: ToolCheck): Promise<unknown> {
  const skipped = skippedTests(check.testResults)
  const ran = skipped > 0 ? withoutCrap(check, present(check.testResults, 'test results')) : check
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
  for (const root of toolPaths(ctx)?.sources ?? []) {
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
