// fallow-ignore-file unused-file -- hashes_once.py and notices_changes.py start it
// What `godot-cli engine run` does about the import cache before it starts Godot, in a process of
// its own, as each run is. Prints `current` when Godot could start at once and `stale` when the run
// went on to import first, which fails here as there is no job to import in.
// Usage: engine-ready.ts <project>
import { env, argv, stderr, stdout } from 'node:process'

type Project = Readonly<{ root: string }>
type Launch = Readonly<{
  ensureImportCache: (ctx: Readonly<{ ws: Project; env: typeof env }>) => Promise<unknown>
}>
type Places = Readonly<{ workspace: (cwd?: string) => Project }>

/**
 * Whether a module of the worktree exports a function by this name.
 * @param module - The module.
 * @param name - The function's name.
 * @returns Whether it does.
 */
const exportsFunction = <T>(module: unknown, name: keyof T & string): module is T =>
  typeof module === 'object' && module !== null && typeof Reflect.get(module, name) === 'function'

const source = `${env['EVALS_WORKTREE'] ?? ''}/packages/godot-cli/src`
const launch: unknown = await import(`${source}/engine/godot.ts`)
const places: unknown = await import(`${source}/core/context.ts`)
if (
  !exportsFunction<Launch>(launch, 'ensureImportCache') ||
  !exportsFunction<Places>(places, 'workspace')
)
  throw new Error('godot-cli no longer exports ensureImportCache and workspace')

try {
  const imported = await launch.ensureImportCache({ ws: places.workspace(argv[2]), env })
  stdout.write(imported === null ? 'current\n' : 'stale\n')
} catch (error) {
  stderr.write(`${String(error)}\n`)
  stdout.write('stale\n')
}
