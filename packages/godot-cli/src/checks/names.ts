import { files, type Workspace } from '@benfeather-skills/engine-runtime'

import { firstParty } from '../core/context.ts'
import { present } from '../core/narrow.ts'

const allowedNames = new Set([
  'README.md',
  '.gitignore',
  '.gdignore',
  '.oxfmtrc.json',
  '.oxlintrc.json',
  '.fallowrc.json',
  // GitHub reads the issue and PR templates only by these names.
  'ISSUE_TEMPLATE',
  'pull_request_template.md',
])

/**
 * The first segment of the path that breaks the naming rule for its place, as a path, or null.
 * @param path - The path.
 * @returns The first segment of the path that breaks the naming rule for its place, as a path, or
 *   null.
 */
function misnamed(path: string): string | null {
  const parts = path.split('/')
  if (parts.length < 2) return null
  const pattern =
    parts[0] === 'docs' || present(parts[0], 'a path part').startsWith('.')
      ? /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/u
      : /^[a-z0-9_]+(?:\.[a-z0-9_]+)*$/u
  for (let i = 0; i < parts.length; i++) {
    const segment = present(parts[i], 'a path part')
    const subpath = parts.slice(0, i + 1).join('/')
    const exempt = (i === 0 && segment.startsWith('.')) || allowedNames.has(segment)
    if (!exempt && !pattern.test(segment)) return subpath
  }
  return null
}

export function checkNames(ws: Workspace): string[] {
  const problems = new Set<string>()
  for (const path of files(ws).filter((p) => firstParty(p))) {
    const name = misnamed(path)
    if (name !== null) problems.add(name)
  }
  return [...problems]
}
