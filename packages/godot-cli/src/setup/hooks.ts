import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

import { atomicJson, files, readJson, type Workspace, run } from '@benfeather-skills/engine-runtime'

import { toolBin } from '../core/config.ts'
import { editorWriteStamp, workspace } from '../core/context.ts'
import { checkoutEditors } from '../core/editors.ts'
import { define, z } from '../core/operations.ts'
import { conflicted, jsonSort } from '../format/format.ts'
import {
  bridgeCommand,
  commandDirectory,
  formatterCommand,
  gitCommand,
  shellGuard,
} from './hook-commands.ts'

// Provider hooks run around every tool call. They must fail open: an error here that blocked the
// call would also block the edit that fixes it. The CLI catches anything thrown and exits 0.

/** What a host gives a hook: the session's folder, the tool call's id and the call's own input. */
const hookInput = z.looseObject({
  cwd: z.string().optional(),
  tool_use_id: z.string().optional(),
  tool_input: z
    .looseObject({ file_path: z.string().optional(), command: z.string().optional() })
    .optional(),
})

/** A host's hook input, as hookInput reads it. */
type HookInput = Readonly<z.infer<typeof hookInput>>
/** The sources' hashes before a shell command, and when it started. */
type Snapshot = Readonly<{ at: number; files: Readonly<Record<string, string>> }>

const isSource = (p: string) =>
  /\.(gd|tscn|tres)$/u.test(p) && !/^(tests|tools|\.tmp|addons)\//u.test(p)
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')

/**
 * The real path of a file that may not exist yet, through its nearest existing ancestor.
 * @param path - The path.
 * @returns The real path of a file that may not exist yet, through its nearest existing ancestor.
 */
function realFile(path: string): string {
  let existing = path
  while (!existsSync(existing) && existing !== dirname(existing)) existing = dirname(existing)
  return join(realpathSync(existing), relative(existing, path))
}

/**
 * The checkout that owns a file, and the file's path inside it, or null outside any checkout.
 * @param path - The path.
 * @param cwd - The folder it runs in.
 * @returns The checkout that owns a file, and the file's path inside it, or null outside any
 *   checkout.
 */
function owner(path: string, cwd: string): { ws: Workspace; file: string } | null {
  const full = realFile(isAbsolute(path) ? path : resolve(cwd, path))
  let dir = dirname(full)
  while (!existsSync(dir) && dir !== dirname(dir)) dir = dirname(dir)
  try {
    const ws = workspace(dir)
    return { ws, file: relative(ws.root, full) }
  } catch {
    return null
  }
}

/**
 * The owner of the file a write names, or null when it names none or one outside any checkout.
 * @param input - The input.
 * @param cwd - The folder it runs in.
 * @returns The owner of the file a write names, or null when it names none or one outside any
 *   checkout.
 */
function writeTarget(input: HookInput, cwd: string): { ws: Workspace; file: string } | null {
  const path = input.tool_input?.file_path
  return path === undefined || path === '' ? null : owner(path, cwd)
}

/**
 * The checkout a shell command runs in, or the session's when it names none.
 * @param input - The input.
 * @param cwd - The folder it runs in.
 * @returns The checkout a shell command runs in, or the session's when it names none.
 */
function commandCheckout(input: HookInput, cwd: string): Workspace {
  try {
    return workspace(commandDirectory(input.tool_input?.command ?? '', cwd))
  } catch {
    return workspace(cwd)
  }
}

// An open editor owns its checkout's sources, a worktree's as much as the main one's.
const editorOwns = (ws: Workspace) => checkoutEditors(ws.root).length > 0

function snapshot(ws: Workspace): Record<string, string> {
  return Object.fromEntries(
    files(ws)
      .filter((p) => isSource(p))
      .map((p) => [p, hash(join(ws.root, p))]),
  )
}

/** What a hook prints for the host, or null to print nothing. */
export type HookReply = object | null

const preToolUse = (output: Readonly<Record<string, string>>) => ({
  hookSpecificOutput: { hookEventName: 'PreToolUse', ...output },
})

function guard(input: HookInput, cwd: string): HookReply {
  const target = writeTarget(input, cwd)
  if (!target || !isSource(target.file) || !editorOwns(target.ws)) return null
  return preToolUse({
    permissionDecision: 'deny',
    permissionDecisionReason: `${target.file} belongs to the open editor. Use its script and scene tools through the editor MCP bridge.`,
  })
}

function changedSince(ws: Workspace, old: Snapshot) {
  return files(ws)
    .filter((p) => isSource(p))
    .filter((p) => {
      const full = join(ws.root, p)
      return statSync(full).mtimeMs >= old.at && old.files[p] !== hash(full)
    })
}

/**
 * What wrote the changed files when it is a writer whose changes are kept, or null.
 * @param command - The command.
 * @returns What wrote the changed files when it is a writer whose changes are kept, or null.
 */
function keptWriter(command: string): string | null {
  if (gitCommand.test(command)) return 'Git wrote them'
  return formatterCommand.test(command) ? 'A formatter wrote them' : null
}

function staleReason(changed: readonly string[], command: string): string {
  const refresh = `godot-cli editor refresh ${changed.join(' ')}`
  const writer = keptWriter(command)
  const advice =
    writer === null
      ? `Its copy is stale and can save over them: undo the change (git diff shows it) and make it through the editor tools, or, if the change is intended, run \`${refresh}\`.`
      : `${writer}, so keep them: have the editor reread them with \`${refresh}\` (or editor_refresh on these paths).`
  return `${changed.join(', ')} changed on disk beside the open editor. ${advice}`
}

function reconcile(ws: Workspace, input: HookInput, stamp: string): HookReply {
  const old = readJson<Snapshot>(stamp)
  rmSync(stamp, { force: true })
  const command = input.tool_input?.command ?? ''
  const bridge = editorWriteStamp(ws)
  // A script that ran `godot-cli mcp call` itself leaves the stamp newer than this command.
  const editorWrote = existsSync(bridge) && statSync(bridge).mtimeMs >= old.at
  if (bridgeCommand.test(command) || editorWrote) return null
  const changed = changedSince(ws, old)
  if (changed.length === 0) return null
  return { decision: 'block', reason: staleReason(changed, command) }
}

async function format(input: HookInput, cwd: string, signal: AbortSignal): Promise<HookReply> {
  const target = writeTarget(input, cwd)
  if (!target || !/\.(md|json|ya?ml|toml|css|ts|js)$/u.test(target.file)) return null
  const full = join(target.ws.root, target.file)
  if (!existsSync(full)) return null
  if (conflicted(target.ws, [target.file]).length > 0)
    return {
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: `Left ${target.file} unformatted: it holds git conflict markers or is unmerged, and formatting would rewrite the markers. Resolve it, then run \`godot-cli format ${target.file}\`.`,
      },
    }
  if (target.file.endsWith('.json')) jsonSort(target.ws, [target.file], false)
  await run([toolBin('oxfmt'), full], { cwd: target.ws.root, signal })
  return null
}

/**
 * The bash halves: snapshot the sources before a command, and flag what it changed after.
 * @param kind - The kind.
 * @param input - The input.
 * @param cwd - The folder it runs in.
 * @returns The bash halves.
 */
function bashHook(kind: string, input: HookInput, cwd: string): HookReply {
  const ws = commandCheckout(input, cwd)
  if (!editorOwns(ws)) return null
  const id = input.tool_use_id?.replaceAll(/[^\w-]/gu, '_')
  if (id === undefined || id === '') return null
  const stamp = join(ws.state, 'hooks', `${id}.json`)
  if (kind === 'bash-before') atomicJson(stamp, { at: Date.now(), files: snapshot(ws) })
  else if (kind === 'bash-after' && existsSync(stamp)) return reconcile(ws, input, stamp)
  return null
}

/**
 * The before half: refuse a bare engine call; otherwise snapshot, and pass on any warning.
 * @param input - The input.
 * @param cwd - The folder it runs in.
 * @returns The before half.
 */
function bashBefore(input: HookInput, cwd: string): HookReply {
  const verdict = shellGuard(input.tool_input?.command ?? '')
  if (verdict?.kind === 'block')
    return preToolUse({ permissionDecision: 'deny', permissionDecisionReason: verdict.reason })
  bashHook('bash-before', input, cwd)
  return verdict === null ? null : preToolUse({ additionalContext: verdict.reason })
}

export function hook(
  kind: string,
  given: unknown,
  signal = new AbortController().signal,
): Promise<HookReply> {
  const input = hookInput.parse(given)
  const cwd = input.cwd ?? process.cwd()
  if (kind === 'format') return format(input, cwd, signal)
  if (kind === 'guard') return Promise.resolve(guard(input, cwd))
  return Promise.resolve(
    kind === 'bash-before' ? bashBefore(input, cwd) : bashHook(kind, input, cwd),
  )
}

define({
  name: 'hook',
  description:
    "Run one of the agent host's tool hooks: `godot-cli hook KIND` reads the host's JSON input on stdin. The host's settings call it; agents don't.",
  schema: z
    .object({
      kind: z
        .enum(['format', 'guard', 'bash-before', 'bash-after'])
        .describe(
          "format: format a written file, leaving one with git conflict markers or unmerged; guard: refuse a write the open editor owns; bash-before and bash-after: snapshot sources around a shell command and flag what it changed; bash-before also refuses a bare godot or blender call, naming the godot-cli or blender-cli command to use, and warns when a git commit is piped, which hides the commit gate's exit status.",
        ),
      input: z
        .record(z.string(), z.unknown())
        .describe("The host's hook input: cwd, tool_use_id and tool_input."),
    })
    .strict(),
  handler: (ctx, input) => hook(input.kind, { cwd: ctx.ws.root, ...input.input }, ctx.signal),
})
