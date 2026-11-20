import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { files, type Workspace } from 'dev-runtime'

import { config } from '../core/config.ts'
import { firstParty } from '../core/context.ts'
import { present } from '../core/narrow.ts'
import { creditRows } from './asset-audit.ts'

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

/** The first segment of the path that breaks the naming rule for its place, as a path, or null. */
function misnamed(path: string, packs: readonly string[]): string | null {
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
    if (packs.includes(subpath)) return null
  }
  return null
}

// Every .blend sits in assets.blenderProjects, at any depth.
function blenderPlace(ws: Workspace, path: string): string | null {
  const { blenderProjects = '' } = config(ws).assets ?? {}
  if (blenderProjects === '' || path.startsWith(blenderProjects + '/')) return null
  return /\.blend\d*$/u.test(path)
    ? `${path}: Blender projects belong in ${blenderProjects}/; move it there`
    : null
}

/** The folders third-party credits claim whole, whose shipped names stay as they are. */
function thirdPartyPacks(ws: Workspace): string[] {
  try {
    return creditRows(ws)
      .rows.filter((r) => r.item.origin === 'third-party')
      .flatMap((r) =>
        Array.isArray(r.item.files)
          ? r.item.files
              .filter((p): p is string => typeof p === 'string' && p.endsWith('/'))
              .map((p) => p.slice(6, -1))
          : [],
      )
  } catch {
    // The credits audit reports malformed files.
    return []
  }
}

export function checkNames(ws: Workspace): string[] {
  const problems = new Set<string>()
  const packs = thirdPartyPacks(ws)
  for (const path of files(ws).filter((p) => firstParty(p))) {
    const misplaced = blenderPlace(ws, path)
    if (misplaced !== null) problems.add(misplaced)
    const name = misnamed(path, packs)
    if (name !== null) problems.add(name)
  }
  return [...problems]
}

export function checkLibrary(ws: Workspace): string[] {
  const library = config(ws).policies.libraryPath
  if (library === undefined || library === '') return []
  const problems: string[] = []
  for (const path of files(ws).filter(
    (p) =>
      !p.startsWith(library + '/') &&
      /\.(gd|tscn|tres|godot|cfg|json|import|gdshader|gdextension|csv)$/u.test(p),
  )) {
    readFileSync(join(ws.root, path), 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (line.includes(`res://${library}`)) problems.push(`${path}:${i + 1}: ${line}`)
      })
  }
  return problems
}
