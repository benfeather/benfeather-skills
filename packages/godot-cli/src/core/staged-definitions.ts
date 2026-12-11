import type { z } from 'zod'

import { defineVerifyStep, type VerifyStep } from '../verify/verify-steps.ts'
import type { Definition } from './operations.ts'
import { defineProjectOperation } from './project-operation.ts'
import { stagedExtensionRegistry } from './staged-extension-registry.ts'
import { stagedExtensionScope } from './staged-extension-scope.ts'

/**
 * Binds the APIs used at module evaluation to the snapshot's registry. A process with no registry
 * for the snapshot (a tool check's vitest, run in it) gets them unbound, as from a plain link.
 * @param root - The root folder.
 * @returns What it gives.
 */
export function stagedDefinitions(root: string): Readonly<{
  define: <S extends z.ZodRawShape>(definition: Definition<S>) => void
  defineVerifyStep: (step: VerifyStep) => void
}> {
  const scope = stagedExtensionRegistry.get(root)
  if (scope === undefined) return { define: defineProjectOperation, defineVerifyStep }
  // Bun evaluates dynamic modules outside the caller's AsyncLocalStorage context.
  return {
    define: (definition) => {
      stagedExtensionScope.run(scope, () => {
        defineProjectOperation(definition)
      })
    },
    defineVerifyStep: (step) => {
      stagedExtensionScope.run(scope, () => {
        defineVerifyStep(step)
      })
    },
  }
}
