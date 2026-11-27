import { AsyncLocalStorage } from 'node:async_hooks'

import type { VerifyStep } from '../verify/verify-steps.ts'
import type { Operation } from './operations.ts'

/** Registrations made by a staged extension belong only to the gate that imported it. */
export const stagedExtensionScope = new AsyncLocalStorage<
  Readonly<{
    operations: Map<string, Operation>
    aliases: Map<string, string>
    steps: Map<string, VerifyStep>
  }>
>()
