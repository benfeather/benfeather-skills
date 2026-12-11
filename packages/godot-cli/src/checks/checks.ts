import { files, ToolError, type Workspace } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { changeSet, type ChangeSource } from '../change/change-set.ts'
import { changeSourceOf, refuseNamedWith, type ChangeFlags } from '../change/flags.ts'
import { firstParty, localPath, namedFiles } from '../core/context.ts'
import { define } from '../core/operations.ts'
import { checkLinks } from './links.ts'
import { checkNames } from './names.ts'
import { textureAudit } from './texture-imports.ts'

/**
 * The paths `source` changes that the checkout still holds.
 * @param ws - The checkout.
 * @param source - The source.
 * @returns The paths `source` changes that the checkout still holds.
 */
function changedPaths(ws: Workspace, source: ChangeSource): string[] {
  return changeSet(ws, source)
    .paths.filter((change) => change.difference !== 'deleted')
    .map((change) => change.path)
}

/**
 * The first-party files a check covers among those given (a folder giving every file under it),
 * those the change the flags name still holds (change/flags.ts), or else every file. Files beside a
 * flag are refused, as is a named path that doesn't exist or holds nothing the check covers.
 * @param ws - The checkout.
 * @param input - The input.
 * @param predicate - The predicate.
 * @returns The first-party files a check covers among those given.
 */
export function selectFiles(
  ws: Workspace,
  input: ChangeFlags & Readonly<{ files?: readonly string[] }>,
  predicate = (_file: string) => true,
): string[] {
  const named = input.files !== undefined && input.files.length > 0
  refuseNamedWith(named, input, 'files')
  const source = changeSourceOf(input)
  const selected = named
    ? [...new Set(input.files.flatMap((p) => namedFiles(ws, p)))]
    : source === undefined
      ? files(ws)
      : changedPaths(ws, source)
  const kept = selected
    .filter((p) => firstParty(p) && predicate(p))
    .map((path) => {
      localPath(ws, path, true)
      return path
    })
  // Files named explicitly that the check would skip are a mistake, not a pass.
  if (named && kept.length === 0)
    throw new ToolError(
      'NO_MATCHING_FILES',
      `None of ${input.files.join(', ')} is or holds a file this check covers.`,
      { files: input.files },
    )
  return kept
}

/**
 * The GDScript files among the paths.
 * @param paths - The paths.
 * @returns The GDScript files among the paths.
 */
export function projectScripts(paths: readonly string[]): string[] {
  return paths.filter((path) => path.endsWith('.gd'))
}

// What to do about each check's problems, for its error message.
export const advice = {
  links:
    'Fix or remove each broken link and path; an example link goes in a code span or fence, an example path in a fence or with a <placeholder>.',
  names:
    'Rename each to the rule for its place (snake_case where Godot imports, kebab-case in docs/ and the dot-folders), or move it where its line says, with assets move or the editor so its sidecars follow.',
  scenarios:
    'Give each scenario a recipe with scenario register, or, when it drives nothing itself, add the helper mark on a line of its own in its header.',
  assets: "Set each 3D texture's .import as its line says.",
}

export function failOn(problems: readonly string[], code: string, fix: string): { checked: true } {
  if (problems.length > 0)
    throw new ToolError(code, `${problems.length} problems. ${fix}`, problems)
  return { checked: true }
}

// The file selection most checks take, described for MCP clients.
export const describedFiles = {
  files: z
    .array(z.string())
    .default([])
    .describe(
      'Files or folders to act on, relative to the project root or absolute inside it, a folder meaning every first-party file under it; empty means every first-party file (or the changed ones with changed).',
    ),
  changed: z
    .boolean()
    .default(false)
    .describe(
      'With no files given, act only on the files that differ from HEAD, staged or not, and new untracked ones; false acts on every first-party file.',
    ),
}

define({
  name: 'check links',
  description:
    "Fail each relative Markdown link to a missing file or out of the checkout, and each code span naming a missing path under a top-level folder git tracks (from the root or the page's folder; a name with no extension passes when it begins a file's). It skips spans with a space, glob, placeholder (<n>, %s) or scheme but res://, under a hidden folder (.tmp/, .vscode/) or ignored by git, a path under another folder (a feature's art/x.png), and .scratch/ pages' spans, a record of past paths. Run it after moving files or editing docs.",
  schema: z.object({ files: describedFiles.files }).strict(),
  positional: ['files'],
  handler: (ctx, input) =>
    failOn(
      checkLinks(
        ctx.ws,
        selectFiles(ctx.ws, input, (p) => p.endsWith('.md')),
      ),
      'LINKS_FAILED',
      advice.links,
    ),
})
define({
  name: 'check names',
  description:
    'Fail each file name that breaks the naming rule for its place. Run it after adding, renaming or moving files.',
  schema: z.object({}).strict(),
  handler: (ctx) => failOn(checkNames(ctx.ws), 'NAMES_FAILED', advice.names),
})
define({
  name: 'assets audit',
  description:
    "Fail each texture a model or 3D material uses whose .import still waits on 3D detection (detect_3d/compress_to=1, as a headless import leaves it), which the first editor to show it rewrites. Run it after importing a model's new textures. A project's own asset rules (credits, an asset library) go in its extension as a defineVerifyStep.",
  schema: z.object({}).strict(),
  handler: (ctx) => failOn(textureAudit(ctx.ws), 'ASSETS_FAILED', advice.assets),
})
