import { ToolError } from 'dev-runtime'
import type { z } from 'zod'

import { defineVerifyStep, type VerifyStep } from '../verify/verify-steps.ts'
import type { Definition } from './operations.ts'
import { defineProjectOperation } from './project-operation.ts'
import { stagedExtensionRegistry } from './staged-extension-registry.ts'
import { stagedExtensionScope } from './staged-extension-scope.ts'

/** Binds the APIs used at module evaluation to the snapshot's registry. */
export function stagedDefinitions(root: string): Readonly<{
  define: <S extends z.ZodRawShape>(definition: Definition<S>) => void
  defineVerifyStep: (step: VerifyStep) => void
}> {
  const scope = stagedExtensionRegistry.get(root)
  if (scope === undefined) throw new ToolError('INTERNAL_ERROR', 'No staged extension registry.')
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
