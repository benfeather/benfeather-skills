import { posix } from 'node:path'

import type { Finding } from '../finding.ts'
import type { Rule } from '../rule.ts'
import type { Skill } from '../skill.ts'
import { stripCode } from '../strip-code.ts'

/** The target of an inline link, `[text](target)`. */
const INLINE_TARGET = /(?<=\]\(\s*<?)[^\s)>]+/gu
/** The target of a reference definition, `[label]: target`. */
const DEFINITION_TARGET = /(?<=^ {0,3}\[[^\]]+\]:\s*<?)[^\s>]+/gu
/** A URL scheme, a protocol-relative or absolute path, or an in-page anchor: not a relative link. */
const NOT_RELATIVE = /^(?:[a-z][\d+.a-z-]*:|\/|#)/iu

/**
 * Every link target in a Markdown document's prose, with its 1-based line.
 *
 * @param text - The Markdown document.
 * @returns Each target and its line.
 */
function linkTargets(text: string): { readonly target: string; readonly line: number }[] {
  return stripCode(text).flatMap((line, index) =>
    [...line.matchAll(INLINE_TARGET), ...line.matchAll(DEFINITION_TARGET)].map(([target]) => ({
      target,
      line: index + 1,
    })),
  )
}

/**
 * Whether a path inside the skill names one of its files or folders.
 *
 * @param skill - The skill.
 * @param path - A normalised path inside it.
 * @returns True when a file or folder has that path.
 */
function exists(skill: Skill, path: string): boolean {
  return path === '.' || skill.files.some((file) => file === path || file.startsWith(`${path}/`))
}

/**
 * Whether a link from `file` reaches a file or folder inside the same skill.
 *
 * @param skill - The skill.
 * @param file - The Markdown file holding the link.
 * @param target - The link's target.
 * @returns True when the target exists inside the skill.
 */
function resolves(skill: Skill, file: string, target: string): boolean {
  const path = target.replace(/[#?].*$/u, '')
  const resolved = posix.normalize(posix.join(posix.dirname(file), path)).replace(/\/$/u, '')
  return !resolved.startsWith('..') && exists(skill, resolved)
}

/**
 * Every relative link in a skill's Markdown resolves to a file or folder inside the skill, which
 * is all a harness installs. Links in code are examples and are skipped.
 *
 * @param skill - The skill to check.
 * @returns A finding per broken link, with its line.
 */
export const relativeLinks: Rule = (skill) =>
  [...skill.markdown].flatMap(([file, text]) =>
    linkTargets(text)
      .filter(({ target }) => !NOT_RELATIVE.test(target) && !resolves(skill, file, target))
      .map(({ target, line }): Finding => ({
        skill: skill.folder,
        rule: 'relative-links',
        subject: `${file} -> ${target}`,
        where: `${file}:${line}`,
      })),
  )
