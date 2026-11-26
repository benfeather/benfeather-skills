import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { ToolError, readJson, type Workspace } from 'dev-runtime'
import { z } from 'zod'

import { diskSchema, jobsSchema } from './config-retention.ts'
import { scenariosSchema } from './config-scenarios.ts'

/** The godot-dev package: its src/, its Godot helpers in gd/ and its schema, wherever installed. */
export const toolRoot = resolve(import.meta.dirname, '../..')
/** The folder of the GDScript helpers engine runs load, as res://godot_dev_tools/ (engineProject). */
export const helperRoot = join(toolRoot, 'gd')
/** Engine.memoryGB's default: see its description for the measurements behind it. */
export const defaultMemoryGB = 4
export const defaultMemoryFloorGB = 4
/** Engine.headlessClaimGB's default: see its description for the measurements behind it. */
export const defaultHeadlessClaimGB = 3
/** The fewest test files one GUT shard plays: a run of fewer than twice this many is one process. */
export const minShardFiles = 10
export const projectConfigSchema = z
  .object({
    $schema: z.string().optional(),
    version: z.literal(1).default(1),
    devShell: z
      .enum(['auto', 'nix', 'none'])
      .default('auto')
      .describe(
        "Whether operations that run the project's tools (Godot, the formatter, the linter) enter its Nix dev shell: nix always, none never, auto when devShellFlake holds a flake.nix. Default auto.",
      ),
    devShellFlake: z
      .string()
      .optional()
      .describe(
        "The folder holding the project's flake.nix, relative to the root. A flake in its own folder keeps Nix from copying every tracked file (LFS assets included) to the store on each entry. Default nix when nix/flake.nix exists, else the root.",
      ),
    engine: z
      .object({
        executable: z.string().default('godot'),
        minimumVersion: z.string().default('4.5.0'),
        environment: z.record(z.string(), z.string()).default({}),
        slots: z
          .number()
          .int()
          .min(1)
          .max(256)
          .optional()
          .describe(
            "How many Godot processes every checkout of this repository on the machine may run at once, together: tests, scenario copies, renders, imports, engine runs and the editor each take a slot a process and wait for one when none is free; play takes its slots at once, never waiting, and is listed as their holder, so later launches wait for it. Waiters are served first come, first served, so a launch needing several slots is not starved by single ones; a launch inside another's admission (DEV_RUNTIME_ADMISSION) takes what its parent holds, and the slots it lacks only when free, failing RESOURCE_BUSY at once otherwise. Each checkout admits by its own profile's size, so checkouts whose profiles differ share the pool unevenly. GODOT_DEV_SLOTS overrides it for one run. Default: half the machine's cores, at least 2.",
          ),
        memoryGB: z
          .number()
          .min(0)
          .default(defaultMemoryGB)
          .describe(
            `The resident memory in GB one Godot process may hold: tests, scenario copies, sweeps, engine runs, play and the editor. A watchdog measures each run's processes every 250 ms and stops a run with one over it, or all over it times the copies, failing MEMORY_LIMIT; on Linux with a systemd user manager the run also goes in a scope whose MemoryMax, a quarter higher, the kernel enforces without swap. The editor's scope also slows it at the limit (MemoryHigh) before the kernel would end it; render run's and network run's own commands run under no cap, each claiming one engine, while each godot-dev launch inside them is capped as its own. A scenario recipe's memoryGB takes its place for that scenario's copies, and GODOT_DEV_MEMORY_GB overrides both for one run; 0 turns it off. Each capped run claims what it is expected to hold of the machine's engine memory while it runs (RAM less 4 GB, or GODOT_DEV_MEMORY_BUDGET_GB), waiting its turn when the claims would not fit: engine.headlessClaimGB a headless process, a scenario's recent peak with a quarter's headroom, a drawn process its whole limit; the limit stays what stops it. Default ${defaultMemoryGB}: a GUT run of every test peaked at 2.4 GB, a headless scenario copy at 1 GB, and a runaway copy reached 9 GB in 45 s.`,
          ),
        headlessClaimGB: z
          .number()
          .positive()
          .default(defaultHeadlessClaimGB)
          .describe(
            `The memory in GB a headless Godot process (a GUT run, a headless engine run or sweep, a headless scenario copy with no recent peak) claims of the machine's engine memory while it runs: what it is expected to hold, not its limit (engine.memoryGB), which still stops it. A scenario with recent plays claims its peak a process a quarter higher instead, rounded up to half a GB; a drawn process claims its whole limit until it has plays. Never more than the limit. Default ${defaultHeadlessClaimGB}: headless scenario copies peaked at 2.2 to 2.8 GB over 54 runs, a GUT run of every test at 2.4 GB.`,
          ),
        memoryFloorGB: z
          .number()
          .min(0)
          .default(defaultMemoryFloorGB)
          .describe(
            `The memory available (MemAvailable) in GB an engine run (scenario run, test, verify and the other engine operations) needs to start, rather than start a run the machine can only feed by swapping. Under it a launch waits for memory to free, holding no engine slots, as long as a slot wait (90 s, or 5 minutes in a job), then fails LOW_MEMORY, retryable; a launch inside a capped engine run fails so at once. While a run holds more than its claim (engine.headlessClaimGB, a scenario's learned peak), the watchdog stops it LOW_MEMORY, retryable, when the machine's MemAvailable falls under it. A floor over the machine's RAM fails MEMORY_FLOOR_UNREACHABLE. 0 turns it off; GODOT_DEV_MEMORY_FLOOR_GB sets it for one run. Default ${defaultMemoryFloorGB}.`,
          ),
      })
      .strict()
      .default({
        executable: 'godot',
        minimumVersion: '4.5.0',
        environment: {},
        memoryGB: defaultMemoryGB,
        headlessClaimGB: defaultHeadlessClaimGB,
        memoryFloorGB: defaultMemoryFloorGB,
      }),
    format: z
      .object({
        gdscript: z.array(z.string()).min(1).default(['gdformat']),
        lint: z.array(z.string()).min(1).default(['gdlint']),
        sortJson: z.boolean().default(false),
      })
      .strict()
      .default({ gdscript: ['gdformat'], lint: ['gdlint'], sortJson: false }),
    policies: z
      .object({
        names: z.boolean().default(false),
        creditsFile: z.string().optional(),
        libraryPath: z.string().optional(),
        wallClock: z
          .array(z.string())
          .optional()
          .describe(
            "Folders whose GDScript times itself by the game's own clock: the lint fails each read of the wall clock there (Time.get_ticks_msec(), Time.get_ticks_usec(), Time.get_unix_time_from_system(), OS.delay_msec()) with no comment holding 'Real time:' on its line or earlier in its function. An entry starting with ! leaves its folder out.",
          ),
        docBudgets: z
          .object({
            files: z
              .record(z.string(), z.number().int().positive())
              .describe(
                'Each budgeted file or glob, relative to the root, with its budget in tokens (a token is 4 bytes); a glob budgets each file it matches.',
              ),
            total: z
              .number()
              .int()
              .positive()
              .optional()
              .describe('The budget in tokens of all the budgeted files together. Default: none.'),
          })
          .strict()
          .optional()
          .describe(
            'Size budgets for the agent docs: check docs, and the gate, fail each file over its budget and a total over its own. Default: none, no budgets.',
          ),
      })
      .strict()
      .default({ names: false }),
    tests: z
      .object({
        directory: z
          .string()
          .default('tests')
          .describe('The folder whose GUT tests, at any depth, `test` runs. Default tests.'),
        suffix: z
          .string()
          .default('_test.gd')
          .describe("The ending of a test file's name. Default _test.gd."),
        testBudget: z
          .number()
          .positive()
          .default(30)
          .describe(
            "The seconds of wall time one GUT test function may take, from GUT starting it to its next (its before_each and after_each, and its script's after_all after the last; a script's before_all is its own): a test function past it stops the run, which fails naming it. Default 30.",
          ),
        shards: z
          .number()
          .int()
          .positive()
          .default(4)
          .describe(
            `The most GUT processes one run splits its test files across, played at once, each a shard of at least ${minShardFiles} files in its own private project, engine slot and memory claim; no more than the machine's Godot pool and engine memory budget hold, whatever is free, as a shard the machine can't start yet queues like any launch; one process inside an engine slot or memory claim the run inherits. Shards are balanced by each file's recent seconds (.tmp/godot-dev/gut-times.jsonl in the main checkout). 1 plays every run in one process. Default 4.`,
          ),
        command: z
          .array(z.string())
          .min(1)
          .optional()
          .describe(
            "A test runner to run in place of GUT: {project} is the job-private project's path, {toolkit} this toolkit's and the element {names} the tests named.",
          ),
      })
      .strict()
      .default({ directory: 'tests', suffix: '_test.gd', testBudget: 30, shards: 4 }),
    scenarios: scenariosSchema,
    typescript: z
      .object({
        project: z.string(),
        sources: z.array(z.string()).optional(),
        fallowConfig: z.string().optional(),
        minHealthScore: z
          .number()
          .min(0)
          .max(100)
          .optional()
          .describe('The lowest Fallow health score (0-100) check tools and verify accept.'),
      })
      .strict()
      .optional(),
    // Settings of `check options` (src/checks/options.ts).
    options: z
      .object({
        documents: z
          .array(z.string())
          .default(['docs/**/*.md'])
          .describe(
            'Globs of the Markdown files whose fenced blocks and code spans hold commands to check; a glob starting with ! leaves its matches out. The default is every Markdown file under docs/.',
          ),
        allowed: z
          .record(z.string(), z.array(z.string()))
          .default({})
          .describe(
            'Options no script parses that may still be passed, keyed by the scenario script (tests/scenarios/x.gd) or the document that passes them, until each is rebuilt.',
          ),
      })
      .strict()
      .optional()
      .describe(
        'Enables `check options`, which fails a game option that a scenario recipe, a scenario header or a documented command passes and no GDScript names as a "--option" literal.',
      ),
    extensions: z.array(z.string()).default([]),
    jobs: jobsSchema,
    disk: diskSchema,
    sweep: z.object({ script: z.string() }).strict().optional(),
    editor: z
      .object({ mainCheckoutOnly: z.boolean().default(false) })
      .strict()
      .default({ mainCheckoutOnly: false }),
    assets: z
      .object({
        converters: z.string().optional(),
        blenderProjects: z
          .string()
          .optional()
          .describe(
            'The folder every .blend lives under, at any depth; check names fails one outside it. Default: none, no rule.',
          ),
      })
      .strict()
      .optional(),
  })
  .strict()
export type ProjectConfig = z.output<typeof projectConfigSchema>

/** A schema issue as the profile's loading reads it: an unknown key's issue names its keys. */
type Issue = Readonly<{ code: string; path: readonly PropertyKey[]; keys?: readonly string[] }>

function invalid(issues: unknown): ToolError {
  return new ToolError(
    'PROJECT_CONFIG_INVALID',
    'godot-dev.json does not match the project schema.',
    issues,
  )
}

/** The profile with the keys an issue names unknown left out, and those keys' dotted names. */
function withoutUnknown(
  profile: unknown,
  issues: readonly Issue[],
): { profile: unknown; unknown: string[] } {
  const copy = structuredClone(profile) as Record<string, unknown>
  const unknown: string[] = []
  for (const issue of issues) {
    const owner = issue.path.reduce<unknown>(
      (at, key) => (at as Record<PropertyKey, unknown>)[key],
      copy,
    ) as object
    for (const key of issue.keys ?? []) {
      Reflect.deleteProperty(owner, key)
      unknown.push([...issue.path, key].join('.'))
    }
  }
  return { profile: copy, unknown }
}

const warned = new Set<string>()

/**
 * The project profile, godot-dev.json. A key this toolkit doesn't know (one a newer toolkit added,
 * which a merge brings while an older process runs) is left out with a warning on stderr, once a
 * process; any other mismatch fails. `strict` fails on unknown keys too, as the gate does.
 */
export function config(ws: Workspace, strict = false): ProjectConfig {
  const path = join(ws.root, 'godot-dev.json')
  const profile: unknown = existsSync(path) ? readJson(path) : {}
  const parsed = projectConfigSchema.safeParse(profile)
  if (parsed.success) return parsed.data
  const { issues } = parsed.error
  if (strict || issues.some((issue) => issue.code !== 'unrecognized_keys')) throw invalid(issues)
  const known = withoutUnknown(profile, issues)
  const again = projectConfigSchema.safeParse(known.profile)
  if (!again.success) throw invalid(again.error.issues)
  const names = known.unknown.join(', ')
  if (!warned.has(`${path} ${names}`)) {
    warned.add(`${path} ${names}`)
    console.error(
      `godot-dev.json: ignoring ${names}, which this toolkit doesn't know: a newer toolkit's key (rebuild godot-dev, or reconnect a long-running MCP server) or a typo.`,
    )
  }
  return again.data
}

/**
 * The executable a dependency of godot-dev ships as `bin`, from godot-dev's own packages, never the
 * project's.
 */
export function toolBin(packageName: string, bin = packageName): string {
  const manifest = Bun.resolveSync(`${packageName}/package.json`, toolRoot)
  const field = (
    JSON.parse(readFileSync(manifest, 'utf8')) as { bin?: string | Record<string, string> }
  ).bin
  const path = typeof field === 'string' ? field : field?.[bin]
  if (path === undefined)
    throw new ToolError('INTERNAL_ERROR', `${packageName} has no ${bin} executable.`)
  return join(dirname(manifest), path)
}

/** A file of one of godot-dev's dependencies, resolved from its own packages, never the project's. */
export function dependencyFile(packageName: string, path: string): string {
  return join(dirname(Bun.resolveSync(packageName, toolRoot)), path)
}

/** The version of one of godot-dev's dependencies, from its own packages. */
export function dependencyVersion(packageName: string): string {
  const manifest = Bun.resolveSync(`${packageName}/package.json`, toolRoot)
  return (JSON.parse(readFileSync(manifest, 'utf8')) as { version?: string }).version ?? ''
}
