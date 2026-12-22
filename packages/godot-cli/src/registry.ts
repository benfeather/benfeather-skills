// The built-in operations: each module defines its own as it loads. The table names them without
// loading them, so a command that names one loads that one alone.
import { operations } from './core/operations.ts'

/** A set of built-in operations and the module that defines them. */
interface OperationModule {
  readonly names: readonly string[]
  readonly load: () => Promise<unknown>
}

/** Every module that defines operations, in the order help lists them. */
const modules: readonly OperationModule[] = [
  {
    names: ['check links', 'check names', 'assets audit'],
    load: () => import('./checks/checks.ts'),
  },
  { names: ['check bare-load'], load: () => import('./checks/bare-load.ts') },
  { names: ['image sheet'], load: () => import('./engine/visuals.ts') },
  { names: ['scenario affected'], load: () => import('./scenario/affected.ts') },
  { names: ['format', 'format comments'], load: () => import('./format/format.ts') },
  { names: ['check types'], load: () => import('./checks/type-check.ts') },
  { names: ['check scripts'], load: () => import('./checks/scripts.ts') },
  { names: ['import'], load: () => import('./engine/import-operation.ts') },
  { names: ['test', 'merge-tests'], load: () => import('./game-tests/gate-tests.ts') },
  { names: ['engine run'], load: () => import('./engine/run.ts') },
  { names: ['outline'], load: () => import('./format/outline.ts') },
  { names: ['assets move'], load: () => import('./assets/move.ts') },
  { names: ['scenario run'], load: () => import('./scenario/scenarios.ts') },
  { names: ['scenario list'], load: () => import('./scenario/list.ts') },
  { names: ['scenario register'], load: () => import('./scenario/register.ts') },
  { names: ['doctor'], load: () => import('./setup/doctor.ts') },
  { names: ['hooks install'], load: () => import('./setup/git-hooks.ts') },
  { names: ['setup'], load: () => import('./setup/setup.ts') },
  { names: ['init'], load: () => import('./setup/checkout.ts') },
  { names: ['mcp catalog'], load: () => import('./mcp/mcp.ts') },
  {
    names: ['editor status', 'editor start', 'editor restart', 'editor stop', 'editor refresh'],
    load: () => import('./editor/operations.ts'),
  },
  { names: ['network run', 'render run'], load: () => import('./engine/runs.ts') },
  { names: ['seed sweep'], load: () => import('./engine/seed-sweep.ts') },
  {
    names: ['job list', 'job inspect', 'job wait', 'job cancel', 'job prune'],
    load: () => import('./jobs/jobs.ts'),
  },
  { names: ['job start'], load: () => import('./jobs/start.ts') },
  { names: ['evidence pin'], load: () => import('./jobs/evidence.ts') },
  { names: ['hook'], load: () => import('./setup/hooks.ts') },
  { names: ['mcp call'], load: () => import('./mcp/call.ts') },
  { names: ['mcp script-write'], load: () => import('./mcp/scripts.ts') },
  { names: ['worktree add', 'worktree remove'], load: () => import('./builds/worktrees.ts') },
  { names: ['export'], load: () => import('./builds/builds.ts') },
  { names: ['verify'], load: () => import('./verify/verification.ts') },
  { names: ['mcp addon'], load: () => import('./mcp/addon.ts') },
  { names: ['scene inspect', 'scene shot'], load: () => import('./scene/scene.ts') },
  { names: ['scene movie'], load: () => import('./scene/movie.ts') },
  { names: ['scene trace'], load: () => import('./scene/trace.ts') },
  { names: ['scene views'], load: () => import('./scene/views.ts') },
  { names: ['scene walk'], load: () => import('./scene/walk.ts') },
  { names: ['image crop'], load: () => import('./image/crop-operation.ts') },
  { names: ['image stats', 'image diff'], load: () => import('./image/numbers.ts') },
  { names: ['scene rig', 'scene clips'], load: () => import('./scene/rig.ts') },
  { names: ['scene placement-audit'], load: () => import('./placement/audit.ts') },
  { names: ['scene placement-audit compare'], load: () => import('./placement/compare.ts') },
  { names: ['scene bench'], load: () => import('./bench/bench.ts') },
  { names: ['scene bench compare'], load: () => import('./bench/compare.ts') },
]

/** Every built-in operation's name, in the order help lists them. */
export const builtInNames: readonly string[] = modules.flatMap(({ names }) => names)

/** The words that ask for help, which lists every operation. */
const listsAll: ReadonlySet<string> = new Set(['help', '--help'])

/** The operations that run or read any other, so need every one loaded. */
const readsRegistry: ReadonlySet<string> = new Set(['job start', 'verify'])

/**
 * Loads modules side by side, then puts the built-in operations in builtInNames' order: each defines
 * its own as it finishes loading, so help would list them in another order every time.
 * @param some - The modules.
 * @returns Once their operations are defined.
 */
async function loadModules(some: readonly OperationModule[]): Promise<void> {
  await Promise.all(some.map(({ load }) => load()))
  for (const name of builtInNames) {
    const operation = operations.get(name)
    if (operation === undefined) continue
    operations.delete(name)
    operations.set(name, operation)
  }
}

/**
 * Loads every built-in operation into the registry; once they are loaded, it loads nothing more.
 * @returns Once every operation is defined.
 */
export async function loadOperations(): Promise<void> {
  await loadModules(modules)
}

/**
 * The modules of the operation `name` and those named under it, or of the group `name`.
 * @param name - An operation's name, or its first word.
 * @returns The modules; none when nothing has that name.
 */
const under = (name: string): OperationModule[] =>
  modules.filter(({ names }) =>
    names.some((other) => other === name || other.startsWith(`${name} `)),
  )

/**
 * Loads what a command line's words name: an operation and those named under it (`format comments`
 * under `format`), or a group's (`scene`). Loads every one for help, which lists them, and for an
 * operation that reads the others; none for a first word of no built-in, a project's or a mistake.
 * @param words - The command line's words.
 * @returns Once they are defined.
 */
export async function loadNamedOperations(words: readonly string[]): Promise<void> {
  const [first = 'help'] = words
  const two = words.slice(0, 2).join(' ')
  if (listsAll.has(first) || readsRegistry.has(first) || readsRegistry.has(two))
    return loadOperations()
  const named = under(two)
  await loadModules(named.length > 0 ? named : under(first))
}

/**
 * Loads the module of each built-in operation whose name is registered, once the extensions are in:
 * one an extension's own imports loaded is ready already, and one whose name an extension took
 * fails as it defines it again.
 * @returns Once every registered built-in name is its own operation's.
 */
export async function refuseTakenNames(): Promise<void> {
  const named = modules.filter(({ names }) => names.some((name) => operations.has(name)))
  await Promise.all(named.map(({ load }) => load()))
}
