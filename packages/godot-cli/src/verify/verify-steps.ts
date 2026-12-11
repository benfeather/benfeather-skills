// The gate steps project extensions add to verify, by name, in the order they were defined.

import { type ProcessResult, ToolError } from '@benfeather-skills/engine-runtime'

import type { Context } from '../core/operations.ts'
import { stagedExtensionScope } from '../core/staged-extension-scope.ts'

/** A gate step a project's extension adds to verify, beside its static steps. */
export type VerifyStep = {
  /** The step's name in verify's report; unique, and none of the built-in steps'. */
  readonly name: string
  /** Globs over checkout paths: under `--staged` (or named files) it runs only when one matches. */
  readonly when: readonly string[]
  /** Runs the check: a process result that must succeed, nothing, or a throw to fail the step. */
  readonly run: (ctx: Context) => ProcessResult | undefined | Promise<ProcessResult | undefined>
}

/** The names verify's own steps report under, which no project step may take. */
export const builtInStepNames: ReadonlySet<string> = new Set([
  'format',
  'lint',
  'names',
  'profile',
  'links',
  'scenarios',
  'assets',
  'docs',
  'import_cache',
  'import',
  'types',
  'bare_load',
])

const liveSteps = new Map<string, VerifyStep>()
const stepRegistry = () => stagedExtensionScope.getStore()?.steps ?? liveSteps

/**
 * Adds a step to verify's gate (and so the commit hook's): run beside the static steps, reported
 * and timed like them, and part of the key verify's passes are kept under.
 *
 * @param step - Its name, the globs that call for it under `--staged`, and its check
 * @throws ToolError DUPLICATE_STEP when the name is a built-in step's or already defined
 */
export function defineVerifyStep(step: VerifyStep): void {
  const steps = stepRegistry()
  if (builtInStepNames.has(step.name) || steps.has(step.name))
    throw new ToolError(
      'DUPLICATE_STEP',
      `verify already has a step named ${step.name}: give the project's step another name.`,
    )
  steps.set(step.name, step)
}

/**
 * The project steps defined so far, in the order they were defined.
 * @returns The project steps defined so far, in the order they were defined.
 */
export function verifySteps(): readonly VerifyStep[] {
  return [...stepRegistry().values()]
}
