import { operations } from '../../src/core/operations.ts'
import { present } from '../../src/core/narrow.ts'

/**
 * The text an operation prints for its result's data, as the command line renders it.
 * @param name - The operation's name.
 * @param data - The result's data.
 * @returns The text an operation prints for its result's data.
 */
export function textOf(name: string, data: unknown): string {
  return present(operations.get(name)?.text, `${name}'s text form`)(data)
}
