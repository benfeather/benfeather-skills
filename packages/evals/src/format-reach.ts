import type { SkillOpens, SkillReach } from './skill-reach.ts'

/**
 * Lists skills with how many runs opened each.
 *
 * @param skills - The skills.
 * @returns The text, such as `ours:tdd (1 of 6 runs)`.
 */
function opens(skills: readonly SkillOpens[]): string {
  return skills.map(({ skill, opened, runs }) => `${skill} (${opened} of ${runs} runs)`).join(', ')
}

/**
 * Says how a condition's skills were reached: the ones its runs were told to open, then the ones
 * they opened by themselves, each with how many runs did.
 *
 * @param reach - The reach.
 * @returns The text, without a full stop.
 */
export function reachText(reach: SkillReach): string {
  const { briefed, unprompted, unknown } = reach
  const told = briefed.length === 0 ? 'not briefed' : `briefed to open ${opens(briefed)}`
  const found =
    unprompted.length === 0
      ? `, and no run opened ${briefed.length === 0 ? 'one' : 'another'}`
      : `; opened by themselves ${opens(unprompted)}`
  const many =
    unknown === 1
      ? '1 run opened skill files its log'
      : `${unknown} runs opened skill files their logs`
  const more = unknown === 0 ? '' : `; ${many} can’t name`
  return `${told}${found}${more}`
}
