import type { Rule } from './rule.ts'
import { descriptionBudget } from './rules/description-budget.ts'
import { descriptionTrigger } from './rules/description-trigger.ts'
import { harnessNames } from './rules/harness-names.ts'
import { modelNames } from './rules/model-names.ts'
import { nameMatchesFolder } from './rules/name-matches-folder.ts'
import { prose } from './rules/prose.ts'
import { relativeLinks } from './rules/relative-links.ts'
import { skillMdSize } from './rules/skill-md-size.ts'
import { topLevelEntries } from './rules/top-level-entries.ts'

/**
 * Every house rule, run on every skill after `skills-ref validate`.
 *
 * @param glossary - The terms the repo's `GLOSSARY.md` defines, which the prose rule exempts.
 * @returns The rules.
 */
export function houseRules(glossary: readonly string[]): readonly Rule[] {
  return [
    nameMatchesFolder,
    descriptionBudget,
    descriptionTrigger,
    topLevelEntries,
    relativeLinks,
    skillMdSize,
    harnessNames,
    modelNames,
    prose(glossary),
  ]
}
