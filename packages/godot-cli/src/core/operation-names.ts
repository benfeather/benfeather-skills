// How a call reaches an operation: by its name or the old names a renamed operation still answers
// to, with its arguments parsed by the operation's schema; and the hint a call by a name not an
// operation's own gets when another operation's name ends in the same word.
import { ToolError } from 'dev-runtime'
import type { z } from 'zod'

import { schemaProblems } from './schema-problems.ts'
import { stagedExtensionScope } from './staged-extension-scope.ts'

const aliasTargets = new Map<string, string>()

/** Each deprecated alias, and the name of the operation it routes to. */
export const aliases: ReadonlyMap<string, string> = aliasTargets

/**
 * Routes `alias`, an operation's old name, to the operation now called `target`. An operation
 * defined under the alias's own name (a project's) wins over it.
 */
export function defineAlias(alias: string, target: string): void {
  const registry = stagedExtensionScope.getStore()?.aliases ?? aliasTargets
  if (registry.has(alias)) throw new Error(`Duplicate alias ${alias}`)
  registry.set(alias, target)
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

/** What a call reaches: an operation's own name and the schema its arguments must match. */
export type Callable = Readonly<{ name: string; schema: z.ZodObject }>

/** The operation `name` is a deprecated alias of, saying so on stderr; none when it is no alias. */
function aliased<T extends Callable>(
  operations: ReadonlyMap<string, T>,
  name: string,
): T | undefined {
  const target = stagedExtensionScope.getStore()?.aliases.get(name) ?? aliasTargets.get(name)
  const operation = target === undefined ? undefined : operations.get(target)
  if (operation) console.error(deprecationNotice(name, operation.name))
  return operation
}

/**
 * The operation a call by `name` reaches in `operations`, by its own name or a deprecated alias
 * (which says so on stderr), and `input` parsed by its schema.
 *
 * @param operations - Every operation, by its own name.
 * @param name - The name the call gave.
 * @param input - The call's arguments.
 * @returns The operation and its parsed arguments.
 * @throws ToolError UNKNOWN_OPERATION when no operation answers to `name`, or INVALID_ARGUMENT
 *   naming the path of each field that doesn't match its schema. Either carries withNameHint's hint
 *   where `name` isn't the operation's own, so a bad value under the right name reads as a bad
 *   value.
 */
export function resolveCall<T extends Callable>(
  operations: ReadonlyMap<string, T>,
  name: string,
  input: unknown,
): { operation: T; data: unknown } {
  const operation = operations.get(name) ?? aliased(operations, name)
  if (!operation)
    throw withNameHint(
      new ToolError('UNKNOWN_OPERATION', `No operation ${name}. Use godot-dev help.`),
      name,
      operations.keys(),
    )
  const parsed = operation.schema.safeParse(input)
  if (parsed.success) return { operation, data: parsed.data }
  const problems = schemaProblems(parsed.error.issues)
  const error = new ToolError(
    'INVALID_ARGUMENT',
    `Arguments do not match the operation schema: ${problems.join('; ')}.`,
    parsed.error.issues,
  )
  throw name === operation.name ? error : withNameHint(error, operation.name, operations.keys())
}
