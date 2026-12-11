// merge's checks as the verdict module reads them: a case each check that ran.

import { ToolError } from '@benfeather-skills/engine-runtime'

import { verdictData, verdictOf, type Case, type VerdictData } from '../../verdict/verdict.ts'

/**
 * A failure's details as an object, so the checks' verdict can sit beside them.
 * @param own - Its own.
 * @returns A failure's details as an object, so the checks' verdict can sit beside them.
 */
const asObject = (own: unknown): object =>
  typeof own === 'object' && own !== null && !Array.isArray(own) ? own : { details: own }

/** The checks run so far, judged one at a time, and their verdict. */
export type ChecksJudge = Readonly<{
  /**
   * Runs one check, a case once it passed having checked something (`ran`: a choice of no tests or
   * scenarios is no case). A check that failed on the branch (not one that gave up on the machine,
   * retryable) fails with its own error, its details carrying the checks' verdict with the failed
   * one last, so a job view of merge tallies them.
   */
  judged: <T>(name: string, check: () => Promise<T>, ran?: (value: T) => boolean) => Promise<T>
  /** The verdict of the checks that ran. */
  verdict: () => VerdictData
}>

/**
 * The verdict of the checks `all`.
 * @param all - Every one.
 * @returns The verdict of the checks `all`.
 */
const verdictOver = (all: readonly Case[]): VerdictData =>
  verdictData(verdictOf({ noun: 'check', cases: all }), all)

/**
 * A judge of merge's checks, holding no case yet.
 * @returns A judge of merge's checks, holding no case yet.
 */
export function checksJudge(): ChecksJudge {
  const cases: Case[] = []
  return {
    judged: async (name, check, ran = () => true) => {
      try {
        const value = await check()
        if (ran(value)) cases.push({ name, ok: true })
        return value
      } catch (error) {
        if (!(error instanceof ToolError) || error.retryable) throw error
        const point = `${error.code}: ${error.message.replace(/\n.*/su, '')}`
        const all = [...cases, { name, ok: false, failure: { point } }]
        throw new ToolError(
          error.code,
          error.message,
          { ...asObject(error.details), ...verdictOver(all) },
          { cause: error },
        )
      }
    },
    verdict: () => verdictOver(cases),
  }
}
