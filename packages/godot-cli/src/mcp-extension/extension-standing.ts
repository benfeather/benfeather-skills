// Where a project's copy of godot-dev's toolkit extension stands against the shipped bundle, read
// without changing anything: what the install writes, and what the editor routes require.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { helperRoot } from '../core/config.ts'
import { inspectScript, type Inspected } from './inspect-extension-script.ts'
import { extensionPath } from './mcp-extension.ts'
import { installOrder } from './order.ts'

/**
 * How a project's copy of a shipped script relates to the bundled one, by the bundle's version;
 * removed for a stamped script of an older bundle that the shipped one no longer has.
 */
export type ExtensionState = 'absent' | 'older' | 'current' | 'newer' | 'edited' | 'removed'

/** A shipped script as inspected, with how the project's copy stands. */
export type StandingScript = Inspected & { readonly found: ExtensionState }

/** Where the project's bundle stands against the shipped one, by the main script's VERSION. */
export type Relation = 'behind' | 'level' | 'ahead'

/** The bundle as the project holds it: each shipped script in install order, and the relation. */
export type ExtensionStanding = {
  readonly scripts: readonly StandingScript[]
  readonly relation: Relation
  /** The shipped scripts' file names. */
  readonly names: ReadonlySet<string>
}

/** The bundle folder godot-dev ships. */
export const shippedBundle = join(helperRoot, 'mcp_extension')

const versionOf = (bytes: Buffer | null | undefined) =>
  Number(/^const VERSION := (\d+)$/mu.exec(bytes?.toString('latin1') ?? '')?.[1] ?? 0)

function relationOf(scripts: readonly Inspected[]): Relation {
  const main = scripts.find(({ path }) => path === extensionPath)
  const project = versionOf(main?.copy)
  const shipped = versionOf(main?.stamped)
  if (project === shipped) return 'level'
  return project > shipped ? 'ahead' : 'behind'
}

function stateOf(match: Inspected['match'], relation: Relation): ExtensionState {
  switch (match) {
    case 'absent':
    case 'current':
    case 'edited':
      return match
    // Every pre-trailer release is in the frozen list, below every stamped one.
    case 'legacy':
      return 'older'
    // A stamped copy with another body at the shipped version came from a newer godot-dev: the
    // extension's VERSION is bumped with every change to it.
    case 'stamped':
      return relation === 'behind' ? 'older' : 'newer'
    default:
      return match satisfies never
  }
}

/**
 * Reads the project's copy of each shipped script and how it stands.
 *
 * @param root - The project checkout.
 * @param bundle - The directory holding the shipped scripts.
 * @returns Each script in install order, the bundle's relation and the shipped names.
 */
export function extensionStanding(root: string, bundle = shippedBundle): ExtensionStanding {
  const names = readdirSync(bundle, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.gd'))
    .map(({ name }) => name)
  const sources = new Map(names.map((name) => [name, readFileSync(join(bundle, name), 'utf8')]))
  const inspected = installOrder(sources).map((name) =>
    inspectScript(root, bundle, join(dirname(extensionPath), name)),
  )
  const relation = relationOf(inspected)
  const scripts = inspected.map((script) => ({ ...script, found: stateOf(script.match, relation) }))
  return { scripts, relation, names: new Set(names) }
}

/** The copy that holds the bundle back: the first that is newer or edited, if any. */
export const holderOf = (scripts: readonly StandingScript[]): StandingScript | undefined =>
  scripts.find(({ found }) => found === 'newer' || found === 'edited')
