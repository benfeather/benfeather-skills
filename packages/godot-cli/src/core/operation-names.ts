// How a call's name reaches an operation: the old names a renamed operation still answers to, and
// the hint a call by a name not an operation's own gets when another operation's name ends in the
// same word.
import { ToolError } from 'dev-runtime'

const aliasTargets = new Map<string, string>()

/** Each deprecated alias, and the name of the operation it routes to. */
export const aliases: ReadonlyMap<string, string> = aliasTargets

/**
 * Routes `alias`, an operation's old name, to the operation now called `target`. An operation
 * defined under the alias's own name (a project's) wins over it.
 */
export function defineAlias(alias: string, target: string): void {
  if (aliasTargets.has(alias)) throw new Error(`Duplicate alias ${alias}`)
  aliasTargets.set(alias, target)
}

/** The line a call by a deprecated alias prints on stderr, naming the operation's own name. */
export function deprecationNotice(alias: string, target: string): string {
  return `godot-dev: ${alias} is a deprecated name for ${target}; call ${target}.`
}

const lastWord = (name: string): string | undefined => name.split(' ').at(-1)

// The errors a mistaken name causes; any other comes from running the operation the name reached.
const hintedCodes: ReadonlySet<string> = new Set(['INVALID_ARGUMENT', 'UNKNOWN_OPERATION'])

/**
 * `error` with a hint naming the other `names` that end in the same word as `name` (`animation
 * sweep` for `seed sweep`), when it is an argument or unknown-operation error and there are any;
 * else `error` itself.
 */
export function withNameHint(error: unknown, name: string, names: Iterable<string>): unknown {
  if (!(error instanceof ToolError) || !hintedCodes.has(error.code)) return error
  const similar = [...names].filter((other) => other !== name && lastWord(other) === lastWord(name))
  if (similar.length === 0) return error
  const message = `${error.message} Did you mean: ${similar.join(', ')}?`
  return new ToolError(error.code, message, error.details, {
    retryable: error.retryable,
    cause: error.cause,
  })
}
