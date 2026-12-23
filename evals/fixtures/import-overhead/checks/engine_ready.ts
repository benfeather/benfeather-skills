// What `godot-cli engine run` does about the import cache before it starts Godot, in a process of
// its own, as each run is. Prints `current` when Godot could start at once and `stale` when the run
// went on to import first, which fails here as there is no job to import in.
// Usage: engine_ready.ts <project>
import { env, argv, stderr, stdout } from 'node:process'

type Project = Readonly<{ root: string }>
type Launch = Readonly<{
  ensureImportCache: (ctx: Readonly<{ ws: Project; env: typeof env }>) => Promise<unknown>
}>
type Places = Readonly<{ workspace: (cwd?: string) => Project }>

const source = `${env['EVALS_WORKTREE'] ?? ''}/packages/godot-cli/src`
const { ensureImportCache } = (await import(`${source}/engine/godot.ts`)) as Launch
const { workspace } = (await import(`${source}/core/context.ts`)) as Places

try {
  const imported = await ensureImportCache({ ws: workspace(argv[2]), env })
  stdout.write(imported === null ? 'current\n' : 'stale\n')
} catch (error) {
  stderr.write(`${String(error)}\n`)
  stdout.write('stale\n')
}
