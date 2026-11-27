import { existsSync, readFileSync } from 'node:fs'

import { files, ToolError, type Workspace } from 'dev-runtime'

import { importedIn, inCheckout, type Holds } from '../change/place.ts'
import { config } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { texture3dProblems } from './texture-imports.ts'

const assetPattern =
  /\.(glb|gltf|bin|fbx|blend|obj|dae|png|jpe?g|webp|svg|tga|bmp|exr|hdr|ogg|wav|mp3|ogv|ttf|otf|woff2?)$/iu
export interface CreditItem {
  readonly origin?: unknown
  readonly licence?: unknown
  readonly source?: unknown
  readonly tool?: unknown
  readonly generated?: unknown
  readonly files?: unknown
}
export interface CreditRow {
  readonly label: string
  readonly item: CreditItem
}
interface CreditClaim {
  readonly path: string
  readonly label: string
  readonly item: CreditItem
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The credits file's path and its top-level object; throws when it is unset, missing or no object. */
function creditsObject(ws: Workspace): { credits: string; value: Record<string, unknown> } {
  const credits = config(ws).policies.creditsFile
  if (credits === undefined || credits === '')
    throw new ToolError(
      'FEATURE_NOT_CONFIGURED',
      'Configure policies.creditsFile to enable provenance audits for this project.',
    )
  const path = localPath(ws, credits)
  if (!existsSync(path)) throw new ToolError('ASSET_CREDITS_INVALID', `${credits}: missing`)
  let value: unknown
  try {
    value = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new ToolError('ASSET_CREDITS_INVALID', `${credits}: not valid JSON: ${String(error)}`)
  }
  if (!isRecord(value)) throw new ToolError('ASSET_CREDITS_INVALID', 'Credits must be an object.')
  return { credits, value }
}

// Each credits item, with a problem for each creator that has no items object.
export function creditRows(ws: Workspace): { rows: CreditRow[]; problems: string[] } {
  const { credits, value } = creditsObject(ws)
  const problems: string[] = []
  const rows = Object.entries(value).flatMap(([creator, data]) => {
    const items = isRecord(data) ? data['items'] : undefined
    if (!isRecord(items)) {
      problems.push(`${credits}: ${creator}: has no items object`)
      return []
    }
    return Object.entries(items).map(([name, item]) => ({
      label: `${creator} / ${name}`,
      item: item as CreditItem,
    }))
  })
  return { rows, problems }
}

/**
 * Whether the audit covers the path: Godot imports it (the place rule), and it is the game's own,
 * outside the add-ons, which credit themselves.
 */
const audited = (holds: Holds, path: string, memo: Map<string, boolean>) =>
  !path.startsWith('addons/') && importedIn(holds, path, memo)

const nonempty = (value: unknown) => typeof value === 'string' && value.length > 0

/** What a credits item lacks for its origin. */
function provenanceProblems(label: string, item: CreditItem): string[] {
  const problems: string[] = []
  if (!['third-party', 'generated', 'made'].includes(String(item.origin)))
    problems.push(`${label}: invalid origin`)
  if (!nonempty(item.licence)) problems.push(`${label}: has no licence`)
  if (item.origin === 'third-party' && !nonempty(item.source))
    problems.push(`${label}: third-party needs a source`)
  if (item.origin === 'generated')
    for (const field of ['tool', 'generated'] as const)
      if (!nonempty(item[field])) problems.push(`${label}: generated needs a ${field}`)
  return problems
}

/** A credits item's problems, and its files entries when it has any to claim. */
function checkCredit(
  label: string,
  item: CreditItem,
): { problems: string[]; files: readonly unknown[] } {
  const value: unknown = item
  if (typeof value !== 'object' || value === null)
    return { problems: [`${label}: is not an object`], files: [] }
  const problems = provenanceProblems(label, item)
  if (!Array.isArray(item.files) || item.files.length === 0)
    return { problems: [...problems, `${label}: has no files`], files: [] }
  return { problems, files: item.files }
}

/** Each res:// files entry as a claim on its path, with a problem for each invalid or missing one. */
function creditClaims(
  rows: readonly CreditRow[],
  exists: (path: string) => boolean,
): { claims: CreditClaim[]; problems: string[] } {
  const claims: CreditClaim[] = []
  const problems: string[] = []
  for (const { label, item } of rows) {
    const checked = checkCredit(label, item)
    problems.push(...checked.problems)
    for (const entry of checked.files) {
      if (typeof entry !== 'string' || !entry.startsWith('res://')) {
        problems.push(`${label}: invalid res:// files entry`)
        continue
      }
      const path = entry.slice(6)
      if (!exists(path)) problems.push(`${label}: ${entry} does not exist`)
      claims.push({ path, label, item })
    }
  }
  return { claims, problems }
}

/** Library files and SOURCE.txt files outside the library, which stay out of git. */
function strayFiles(ws: Workspace, paths: readonly string[]): string[] {
  const policy = config(ws).policies
  const library = policy.libraryPath ?? ''
  const holds = inCheckout(ws)
  const memo = new Map<string, boolean>()
  return paths.flatMap((path) => [
    ...(library !== '' && path.startsWith(library + '/')
      ? [`${path}: the asset library stays out of git; copy the file to where it is used`]
      : []),
    ...((path === 'SOURCE.txt' || path.endsWith('/SOURCE.txt')) && audited(holds, path, memo)
      ? [`${path}: only library packs keep a SOURCE.txt; list it in ${policy.creditsFile} instead`]
      : []),
  ])
}

/** The most specific claim covering the path: its own, or its nearest folder's. */
function claimFor(claims: readonly CreditClaim[], path: string): CreditClaim | undefined {
  return claims
    .filter(
      (claim) => path === claim.path || (claim.path.endsWith('/') && path.startsWith(claim.path)),
    )
    .toSorted((a, b) => b.path.length - a.path.length)[0]
}

export function auditAssets(
  ws: Workspace,
  generated = false,
): {
  problems: string[]
  assets: number
  items: number
  generated: { path: string; tool: string }[]
} {
  const policy = config(ws).policies
  const paths = files(ws)
  const present = new Set(paths)
  const credits = creditRows(ws)
  const { claims, problems: claimProblems } = creditClaims(credits.rows, (path) =>
    path.endsWith('/') ? paths.some((p) => p.startsWith(path)) : present.has(path),
  )
  const problems = [...credits.problems, ...claimProblems, ...strayFiles(ws, paths)]
  const holds = inCheckout(ws)
  const memo = new Map<string, boolean>()
  const assets = paths.filter((path) => assetPattern.test(path) && audited(holds, path, memo))
  const output: { path: string; tool: string }[] = []
  for (const path of assets) {
    const claim = claimFor(claims, path)
    if (claim === undefined)
      problems.push(`${path}: no files entry in ${policy.creditsFile} covers it`)
    else if (generated && claim.item.origin === 'generated')
      output.push({ path, tool: String(claim.item.tool) })
  }
  problems.push(
    ...texture3dProblems(
      ws,
      paths.filter((path) => !path.endsWith('.import') || audited(holds, path, memo)),
    ),
  )
  return { problems, assets: assets.length, items: credits.rows.length, generated: output }
}
