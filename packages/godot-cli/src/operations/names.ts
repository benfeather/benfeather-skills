import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { config } from '../core/config.ts'
import { files, firstParty, type Workspace } from '../core/context.ts'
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
    parts[0] === 'docs' || parts[0]!.startsWith('.')
      ? /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/u
      : /^[a-z0-9_]+(?:\.[a-z0-9_]+)*$/u
  for (let i = 0; i < parts.length; i++) {
    const segment = parts[i]!
    const subpath = parts.slice(0, i + 1).join('/')
    const exempt = (i === 0 && segment.startsWith('.')) || allowedNames.has(segment)
    if (!exempt && !pattern.test(segment)) return subpath
    if (packs.includes(subpath)) return null
  }
  return null
}

// Every .blend sits in assets.blenderProjects, at any depth, and the Blender project's own folder
// holds only the MCP server's files (pyproject.toml, uv.lock) and its README.md besides.
const blenderServerFiles = ['README.md', 'pyproject.toml', 'uv.lock']
function blenderPlace(ws: Workspace, path: string): string | null {
  const { blenderProjects = '', blenderProject = '' } = config(ws).assets ?? {}
  if (blenderProjects === '' || path.startsWith(blenderProjects + '/')) return null
  if (/\.blend\d*$/u.test(path))
    return `${path}: Blender projects belong in ${blenderProjects}/; move it there`
  if (
    blenderProject !== '' &&
    path.startsWith(blenderProject + '/') &&
    !blenderServerFiles.includes(path.slice(blenderProject.length + 1))
  )
    return `${path}: ${blenderProject}/ holds only ${blenderServerFiles.join(', ')} and ${blenderProjects}/; move it into ${blenderProjects}/ or out of ${blenderProject}/`
  return null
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
