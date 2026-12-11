// How a call reaches an operation: by its name, with its arguments parsed by the operation's
// schema; and the hint a call by a name not an operation's own gets when another operation's name
// ends in the same word.
import { ToolError } from '@benfeather-skills/engine-runtime'
import type { z } from 'zod'

import { schemaProblems } from './schema-problems.ts'

const lastWord = (name: string): string | undefined => name.split(' ').at(-1)

// The errors a mistaken name causes; any other comes from running the operation the name reached.
const hintedCodes: ReadonlySet<string> = new Set(['INVALID_ARGUMENT', 'UNKNOWN_OPERATION'])

/**
 * `error` with a hint naming the other `names` that end in the same word as `name` (`animation
 * sweep` for `seed sweep`), when it is an argument or unknown-operation error and there are any;
 * else `error` itself.
 * @param error - The error.
 * @param name - The name.
 * @param names - The names.
 * @returns What it gives.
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

/**
 * The operation a call by `name` reaches in `operations`, by its own name, and `input` parsed by
 * its schema.
 *
 * @param operations - Every operation, by its own name.
 * @param name - The name the call gave.
 * @param input - The call's arguments.
 * @returns The operation and its parsed arguments.
 * @throws ToolError UNKNOWN_OPERATION when no operation answers to `name`, or INVALID_ARGUMENT
 *   naming the path of each field that doesn't match its schema. UNKNOWN_OPERATION carries
 *   withNameHint's hint.
 */
export function resolveCall<T extends Callable>(
  operations: ReadonlyMap<string, T>,
  name: string,
  input: unknown,
): { operation: T; data: unknown } {
  const operation = operations.get(name)
  if (!operation)
    throw withNameHint(
      new ToolError('UNKNOWN_OPERATION', `No operation ${name}. Use godot-cli help.`),
      name,
      operations.keys(),
    )
  const parsed = operation.schema.safeParse(input)
  if (parsed.success) return { operation, data: parsed.data }
  const problems = schemaProblems(parsed.error.issues)
  throw new ToolError(
    'INVALID_ARGUMENT',
    `Arguments do not match the operation schema: ${problems.join('; ')}.`,
    parsed.error.issues,
  )
}
