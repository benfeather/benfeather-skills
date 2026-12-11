// An operation made in a test, for the shapes of input no registered operation has.
import { type Operation, z } from '../../src/core/operations.ts'

/**
 * An operation called `name` taking `shape`, its `positional` fields filled in order, that does
 * nothing.
 *
 * @param name - Its name.
 * @param shape - Its input fields.
 * @param positional - The fields its positional words fill.
 * @returns The operation.
 */
export function probe(
  name: string,
  shape: z.ZodRawShape,
  positional: readonly string[] = [],
): Operation {
  return {
    name,
    description: '',
    schema: z.object(shape),
    positional,
    job: false,
    exclusive: false,
    leaseWaitMs: () => 0,
    dev: false,
    needs: {},
    readsMarkdown: true,
    inspectOnly: () => false,
    handler: () => Promise.resolve(null),
  }
}
