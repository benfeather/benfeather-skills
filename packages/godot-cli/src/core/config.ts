import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { ToolError, readJson, type Workspace } from 'dev-runtime'
import { z } from 'zod'

import { diskSchema, jobsSchema } from './config-retention.ts'

/** The godot-dev package: its src/, its Godot helpers in gd/ and its schema, wherever installed. */
export const toolRoot = resolve(import.meta.dirname, '../..')
/** The folder of the GDScript helpers engine runs load, as res://godot_dev_tools/ (engineProject). */
export const helperRoot = join(toolRoot, 'gd')
/** Engine.memoryGB's default: see its description for the measurements behind it. */
export const defaultMemoryGB = 6
export const defaultMemoryFloorGB = 4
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
            "How many headless Godot processes every checkout of this repository on the machine may run at once, together: tests, scenario copies, renders, imports and engine runs each take a slot a process and wait for one when none is free; the editor and play take none. Waiters are served first come, first served, so a launch needing several slots is not starved by single ones; a launch inside another's processes (GODOT_DEV_SLOTS_HELD) takes only the slots its parent's grant lacks. Each checkout admits by its own profile's size, so checkouts whose profiles differ share the pool unevenly. GODOT_DEV_SLOTS overrides it for one run. Default: half the machine's cores, at least 2.",
          ),
        memoryGB: z
          .number()
          .min(0)
          .default(defaultMemoryGB)
          .describe(
            `The resident memory in GB one Godot process of an agent's run may hold: tests, scenario copies, sweeps, engine runs and play. A watchdog measures each run's processes every 250 ms and stops a run with one over it, or all over it times the copies, failing MEMORY_LIMIT; on Linux with a systemd user manager the run also goes in a scope whose MemoryMax, a quarter higher, the kernel enforces without swap. The editor is not limited. GODOT_DEV_MEMORY_GB overrides it for one run; 0 turns it off. Default ${defaultMemoryGB}: a GUT run of every test peaked at 2.4 GB, a headless scenario copy at 1 GB, and a runaway copy reached 9 GB in 45 s.`,
          ),
        memoryFloorGB: z
          .number()
          .min(0)
          .default(defaultMemoryFloorGB)
          .describe(
            `The memory available (MemAvailable) in GB under which scenario run, test, verify and the other engine operations fail LOW_MEMORY before starting, rather than start a run the machine can only feed by swapping. 0 turns it off; GODOT_DEV_MEMORY_FLOOR_GB sets it for one run. Default ${defaultMemoryFloorGB}.`,
          ),
      })
      .strict()
      .default({
        executable: 'godot',
        minimumVersion: '4.5.0',
        environment: {},
        memoryGB: defaultMemoryGB,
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
        command: z
          .array(z.string())
          .min(1)
          .optional()
          .describe(
            "A test runner to run in place of GUT: {project} is the job-private project's path, {toolkit} this toolkit's and the element {names} the tests named.",
          ),
      })
      .strict()
      .default({ directory: 'tests', suffix: '_test.gd', testBudget: 30 }),
    scenarios: z
      .object({
        manifest: z.string(),
        runner: z.string(),
        hostReadyPattern: z.string().default('Hosting'),
        commonArgs: z.array(z.string()).default([]),
        portFlag: z.string().default('--port'),
        peersFlag: z.string().optional(),
        roleEnvironment: z
          .string()
          .default('GODOT_DEV_ROLE')
          .describe(
            "The environment variable that gives each copy of a scenario run its role: host, client, or early for each extra client that joins first. A driver reads it to play its copy's part. Default GODOT_DEV_ROLE.",
          ),
        suites: z.record(z.string(), z.array(z.string())).default({}),
        smokeWhen: z
          .array(z.string())
          .default(['**'])
          .describe(
            "Globs of the paths whose change makes merge play the whole smoke suite, as affected-scenario discovery can't see what they reach: the main scene, the autoloads, networking and spawning, the scenarios and the tools. A branch changing none of them plays the scenarios scenario affected names for its diff, or none when it names none (a docs-only branch). Default ['**']: every branch plays the suite.",
          ),
        checkBudget: z
          .number()
          .positive()
          .default(30)
          .describe(
            "The seconds of wall time a check scenario's run may take, as a check must not take minutes: its copies are stopped there and the run fails, saying to play it faster (--speed 8, a timer shortened through the game's debug commands) or mark its recipe a sweep. A sweep, or a run given --timeout or --out, isn't held to it. Default 30.",
          ),
        shotBudget: z
          .number()
          .positive()
          .default(90)
          .describe(
            "The seconds of wall time a run of a shot scenario (a recipe marked shots, not sweep) may take, as a drawn run holds the machine's GPU while it plays and every other drawn run waits: its copies are stopped there and the run fails, saying to split it or play it faster. A sweep, a recording (--video) or a run given --timeout isn't held to it. Default 90.",
          ),
        seedPattern: z
          .string()
          .optional()
          .describe(
            'A regular expression a copy logs with the seed it played, the number its first group, so a run whose options pin no seed shows it in its tally and a failure says how to replay it. Default: none, no seed shown.',
          ),
        seedFlag: z
          .string()
          .default('--seed')
          .describe(
            'The game option that pins the seed; a run given it shows no seed. Default --seed.',
          ),
      })
      .strict()
      .optional(),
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
