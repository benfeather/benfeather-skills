import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import {
  limitSetting,
  ToolError,
  readJson,
  type Workspace,
} from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { toolRoot } from '../entry-point.ts'
import { diskSchema, jobsSchema } from './config-retention.ts'
import { scenariosSchema } from './config-scenarios.ts'
import { knownErrorsSchema } from './known-errors.ts'
import { present } from './narrow.ts'

/** The folder of the GDScript helpers engine runs load, as res://godot_cli_tools/ (engineProject). */
export const helperRoot = join(toolRoot, 'gd')
/** Engine.memoryGB's default: see its description for the measurements behind it. */
export const defaultMemoryGB = 4
export const defaultMemoryFloorGB = 4
/** Engine.headlessClaimGB's default: see its description for the measurements behind it. */
export const defaultHeadlessClaimGB = 3
/** The fewest test files one GUT shard plays: a run of fewer than twice this many is one process. */
export const minShardFiles = 10
/** A command line: its program, then its arguments. */
const command = z.tuple([z.string()], z.string())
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
        knownErrors: knownErrorsSchema,
        memoryGB: z
          .number()
          .min(0)
          .default(defaultMemoryGB)
          .describe(
            `The resident memory in GB one Godot process may hold: tests, scenario copies, sweeps, engine runs and the editor. A watchdog measures each run's processes every 250 ms and stops a run with one over it, or all over it times the copies, failing MEMORY_LIMIT; on Linux with a systemd user manager the run also goes in a scope whose MemoryMax, a quarter higher, the kernel enforces without swap. Render run's and network run's own commands run under no cap, each claiming one engine, while each godot-cli launch inside them is capped as its own. A scenario recipe's memoryGB takes its place for that scenario's copies, and GODOT_CLI_MEMORY_GB overrides both for one run; 0 turns it off. Each capped run claims what it is expected to hold of the machine's engine memory while it runs (RAM less 4 GB, or ENGINE_RUNTIME_MEMORY_BUDGET_GB), waiting its turn when the claims would not fit: engine.headlessClaimGB a headless process, a scenario's recent peak with a quarter's headroom, a drawn process its whole limit; the limit stays what stops it. Default ${defaultMemoryGB}: a GUT run of every test peaked at 2.4 GB, a headless scenario copy at 1 GB, and a runaway copy reached 9 GB in 45 s.`,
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
            `The memory available (MemAvailable) in GB an engine run (scenario run, test, verify and the other engine operations) needs to start, rather than start a run the machine can only feed by swapping. Under it a launch waits for memory to free, holding no engine slots, as long as a slot wait (90 s, or 5 minutes in a job), then fails LOW_MEMORY, retryable; a launch inside a capped engine run fails so at once. While a run holds more than its claim (engine.headlessClaimGB, a scenario's learned peak), the watchdog stops it LOW_MEMORY, retryable, when the machine's MemAvailable falls under it. A floor over the machine's RAM fails MEMORY_FLOOR_UNREACHABLE. 0 turns it off; GODOT_CLI_MEMORY_FLOOR_GB sets it for one run. Default ${defaultMemoryFloorGB}.`,
          ),
      })
      .strict()
      .default({
        executable: 'godot',
        minimumVersion: '4.5.0',
        environment: {},
        knownErrors: [],
        memoryGB: defaultMemoryGB,
        headlessClaimGB: defaultHeadlessClaimGB,
        memoryFloorGB: defaultMemoryFloorGB,
      }),
    format: z
      .object({
        gdscript: command.default(['gdformat']),
        lint: command.default(['gdlint']),
        sortJson: z.boolean().default(false),
      })
      .strict()
      .default({ gdscript: ['gdformat'], lint: ['gdlint'], sortJson: false }),
    policies: z
      .object({
        names: z.boolean().default(false),
        links: z.boolean().default(true).describe('Run the Markdown link check during verify.'),
        assets: z
          .boolean()
          .default(true)
          .describe('Run the 3D texture import audit during verify.'),
      })
      .strict()
      .default({ names: false, links: true, assets: true }),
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
            `The most GUT processes one run splits its test files across, played at once, each a shard of at least ${minShardFiles} files in its own private project, engine slot and memory claim; no more than the machine's Godot pool and engine memory budget hold, whatever is free, as a shard the machine can't start yet queues like any launch; one process inside an engine slot or memory claim the run inherits. Shards are balanced by each file's recent seconds (.tmp/godot-cli/gut-times.jsonl in the main checkout). 1 plays every run in one process. Default 4.`,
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
    extensions: z.array(z.string()).default([]),
    jobs: jobsSchema,
    disk: diskSchema,
    sweep: z.object({ script: z.string() }).strict().optional(),
    editor: z
      .object({ mainCheckoutOnly: z.boolean().default(false) })
      .strict()
      .default({ mainCheckoutOnly: false }),
  })
  .strict()
export type ProjectConfig = z.output<typeof projectConfigSchema>

/** A schema issue as the profile's loading reads it: an unknown key's issue names its keys. */
type Issue = Readonly<{ path: readonly PropertyKey[]; keys: readonly string[] }>

function invalid(issues: unknown, note: string): ToolError {
  return new ToolError(
    'PROJECT_CONFIG_INVALID',
    `godot-cli.json does not match the project schema.${note}`,
    issues,
  )
}

/** Profile keys that left godot-cli.json for engine-runtime's machine config, by the limit each is. */
const movedKeys: Readonly<Record<string, string>> = { 'engine.slots': limitSetting('slots') }

/**
 * Where each moved key among a profile's unknown `names` is set now, for its message.
 * @param names - The names.
 * @returns Where each moved key among a profile's unknown `names` is set now, for its message.
 */
function movedNote(names: readonly string[]): string {
  const moved = names.flatMap((name) => {
    const setting = movedKeys[name]
    return setting === undefined ? [] : [`${name} is ${setting}`]
  })
  return moved.length === 0 ? '' : ` ${moved.join('; ')}, not godot-cli.json's.`
}

// An object as it is, not a copy: the keys an issue names are deleted from it in place.
const anObject = z.custom<object>((value) => typeof value === 'object' && value !== null)

/**
 * The profile with the keys an issue names unknown left out, and those keys' dotted names.
 * @param profile - The profile.
 * @param issues - The issues.
 * @returns The profile with the keys an issue names unknown left out, and those keys' dotted names.
 */
function withoutUnknown(
  profile: unknown,
  issues: readonly Issue[],
): { profile: unknown; unknown: string[] } {
  const copy = anObject.parse(structuredClone(profile))
  const unknown: string[] = []
  for (const issue of issues) {
    const owner = issue.path.reduce((at, key) => anObject.parse(Reflect.get(at, key)), copy)
    for (const key of issue.keys) {
      Reflect.deleteProperty(owner, key)
      unknown.push([...issue.path, key].join('.'))
    }
  }
  return { profile: copy, unknown }
}

const warned = new Set<string>()

/**
 * The project profile, godot-cli.json. A key this toolkit doesn't know (one a newer toolkit added,
 * which a merge brings while an older process runs) is left out with a warning on stderr, once a
 * process; any other mismatch fails. `strict` fails on unknown keys too, as the gate does.
 * @param ws - The checkout.
 * @param strict - Whether strict.
 * @returns The project profile, godot-cli.json.
 */
export function config(ws: Workspace, strict = false): ProjectConfig {
  const path = join(ws.root, 'godot-cli.json')
  const profile: unknown = existsSync(path) ? readJson(path) : {}
  const parsed = projectConfigSchema.safeParse(profile)
  if (parsed.success) return parsed.data
  const { issues } = parsed.error
  const known = withoutUnknown(
    profile,
    issues.flatMap((issue) => (issue.code === 'unrecognized_keys' ? [issue] : [])),
  )
  const note = movedNote(known.unknown)
  if (strict || issues.some((issue) => issue.code !== 'unrecognized_keys'))
    throw invalid(issues, note)
  // Every issue left was an unknown key, so the profile without them parses.
  const again = projectConfigSchema.parse(known.profile)
  const names = known.unknown.join(', ')
  if (!warned.has(`${path} ${names}`)) {
    warned.add(`${path} ${names}`)
    // oxlint-disable-next-line eslint/no-console -- a profile's unknown keys are a warning on stderr, once a process
    console.error(
      `godot-cli.json: ignoring ${names}, which this toolkit doesn't know: a newer toolkit's key (rebuild godot-cli, or reconnect a long-running MCP server) or a typo.${note}`,
    )
  }
  return again
}

/**
 * The executable a dependency of godot-cli ships under its own name, from godot-cli's own packages,
 * never the project's.
 * @param packageName - The package name.
 * @returns The executable a dependency of godot-cli ships under its own name, from godot-cli's own
 *   packages.
 */
export function toolBin(packageName: string): string {
  const manifest = Bun.resolveSync(`${packageName}/package.json`, toolRoot)
  const { bin } = z
    .object({ bin: z.record(z.string(), z.string()).optional() })
    .parse(JSON.parse(readFileSync(manifest, 'utf8')))
  return join(dirname(manifest), present(bin?.[packageName], `${packageName}'s executable`))
}

/**
 * A file of one of godot-cli's dependencies, resolved from its own packages, never the project's.
 * @param packageName - The package name.
 * @param path - The path.
 * @returns A file of one of godot-cli's dependencies, resolved from its own packages, never the
 *   project's.
 */
export function dependencyFile(packageName: string, path: string): string {
  return join(dirname(Bun.resolveSync(packageName, toolRoot)), path)
}

/**
 * The version of one of godot-cli's dependencies, from its own packages.
 * @param packageName - The package name.
 * @returns The version of one of godot-cli's dependencies, from its own packages.
 */
export function dependencyVersion(packageName: string): string {
  const manifest = Bun.resolveSync(`${packageName}/package.json`, toolRoot)
  const { version } = z
    .object({ version: z.string().optional() })
    .parse(JSON.parse(readFileSync(manifest, 'utf8')))
  return present(version, `${packageName}'s version`)
}
