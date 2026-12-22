import { ToolError, type Workspace } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { changeSet } from '../change/change-set.ts'
import { editorPids, registryEditors } from '../core/editors.ts'
import { define, type Context } from '../core/operations.ts'
import { editorRestart, openEditor, refreshEditor } from './editor.ts'
import { recordSettingsForm, restoreSettingsForm } from './settings-form.ts'
import { editorStop } from './stop.ts'

/**
 * The files the working tree changes from a Git revision itself (no merge base), untracked ones
 * included; none without one.
 * @param ws - The checkout.
 * @param ref - The git reference.
 * @returns The files the working tree changes from a Git revision itself.
 */
function changedSince(ws: Workspace, ref: string | undefined): readonly string[] {
  return ref === undefined || ref === ''
    ? []
    : changeSet(ws, { kind: 'between', from: ref, to: 'worktree' }).paths.map(
        (change) => change.path,
      )
}

/**
 * An editor run's result, after putting back project.godot as the session's editor found it when
 * its saves changed only its form (it saves the file as it opens and quits), so a run that changed
 * no setting leaves no diff; `end` closes the session.
 * @param ctx - The operation's context.
 * @param result - The result.
 * @param end - How it ended.
 * @returns An editor run's result.
 */
function keepSettingsForm<T extends object>(ctx: Context, result: T, end = false): T {
  return restoreSettingsForm(ctx.ws, end) ? { ...result, projectGodotRestored: true } : result
}

define({
  name: 'editor status',
  description:
    "Report this checkout's open editors (however they were started) and their entries in the MCP registry, ~/.local/share/godot-mcp-toolkit/entries/ (under $XDG_DATA_HOME when set), where every Godot copy that loads the add-on registers; read-only. Of two entries on one port the newer wins: a Godot copy started outside godot-cli (a headless editor in a private network finds the editor's port free) evicts the open editor, whose calls fail AUTH_FAILED until editor restart.",
  schema: z
    .object({
      windowed: z
        .boolean()
        .default(false)
        .describe('Leave out headless editors, such as an import; default lists every editor.'),
    })
    .strict(),
  handler: (ctx, input) => ({
    pids: editorPids(ctx.ws, input.windowed),
    registry: registryEditors(ctx.ws),
  }),
})
define({
  name: 'editor start',
  description:
    "Open this checkout's editor in the background with its MCP bridge enabled, and return once it has registered, ended its first filesystem scan and answered a call (a call made while it loads fails AUTH_FAILED, and one made during that scan can crash it); does nothing when one is already open. It refuses, with SETUP_REQUIRED, a checkout whose LFS files are still pointers (run setup), which the editor's import would mark broken. The main checkout's opens on the desktop; a worktree's opens on a private Xvfb display (on macOS, headless) with debugger, debug adapter and language server ports of its own, so several worktrees' editors run at once beside the main one, and mcp call from each reaches only its own. Close a worktree's with editor stop. The editor takes a slot of the machine's Godot pool and a drawn engine's claim of its engine memory (its whole engine.memoryGB), waiting its turn for them as an agent's run does and failing RESOURCE_BUSY, naming their holders, should they stay taken; it holds them until it closes, listed as their holder, so agents' runs make room for it. It runs under no memory cap, since a cap's kill would lose unsaved work. The editor saves project.godot as it opens and quits; when that save changed only the file's form (comments, spacing, 4096 as 4096.0) and no setting, start, restart and stop put back the file as start found it, recorded under .tmp/godot-cli/, and report projectGodotRestored; an edit made before start, staged or not, stays.",
  schema: z
    .object({
      timeout: z.coerce
        .number()
        .positive()
        .default(180)
        .describe(
          'Seconds to wait for the editor to register, end its first scan and answer; default 180.',
        ),
      headless: z
        .boolean()
        .default(false)
        .describe(
          "macOS only: open the main checkout's editor with no window, so it stays off the desktop. The bridge edits and saves scenes as usual, but editor_screenshot fails. A worktree's editor there is always headless. Default false.",
        ),
    })
    .strict(),
  job: true,
  exclusive: true,
  dev: true,
  handler: async (ctx, input) => {
    if (input.headless && process.platform !== 'darwin')
      throw new ToolError(
        'INVALID_ARGUMENT',
        "A headless editor is for macOS, which has no private display: elsewhere, start a worktree's editor to keep it off the desktop.",
      )
    const started = Date.now()
    // A start with no editor open begins a session; one already open keeps its session's record.
    recordSettingsForm(ctx.ws, editorPids(ctx.ws).length === 0)
    const display = input.headless ? 'headless' : {}
    const opened = await openEditor(ctx, [], display, started + input.timeout * 1000)
    return 'running' in opened
      ? opened
      : keepSettingsForm(ctx, {
          ...opened,
          seconds: Math.round((Date.now() - started) / 100) / 10,
        })
  },
})
define({
  name: 'editor restart',
  description:
    "Close this checkout's windowed editor however it was started, reopen it on the same display (a worktree's on its private one), admitted as editor start's is, and wait for its new MCP registry entry, the end of its first scan and its first answered call. Use it when the editor hangs, holds stale classes or answers AUTH_FAILED; its unsaved changes are lost.",
  schema: z
    .object({
      timeout: z.coerce
        .number()
        .positive()
        .default(180)
        .describe(
          'Seconds to wait, once the old editor has closed, for the new one to register, end its first scan and answer; default 180.',
        ),
      grace: z.coerce
        .number()
        .nonnegative()
        .default(10)
        .describe('Seconds each closing editor has to quit before it is killed; default 10.'),
    })
    .strict(),
  job: true,
  exclusive: true,
  dev: true,
  handler: async (ctx, input) => {
    recordSettingsForm(ctx.ws, false)
    return keepSettingsForm(ctx, await editorRestart(ctx, input))
  },
})
define({
  name: 'editor stop',
  description:
    "Close a worktree's editor and stop its private display; run it when the worktree's scene work is done, before the worktree is removed. Unsaved changes are lost. When the editor's saves changed only project.godot's form, it puts back the file as editor start found it (projectGodotRestored), keeping any edit made before. The main checkout's editor belongs to its owner and closes only with main.",
  schema: z
    .object({
      grace: z.coerce
        .number()
        .nonnegative()
        .default(10)
        .describe('Seconds each editor has to quit before it is killed; default 10.'),
      main: z
        .boolean()
        .default(false)
        .describe("Close the main checkout's editor too; default refuses there."),
    })
    .strict(),
  job: true,
  exclusive: true,
  handler: async (ctx, input) => keepSettingsForm(ctx, await editorStop(ctx, input), true),
})
define({
  name: 'editor refresh',
  description:
    'Have the open editor rescan files changed on disk (extensions_refresh, editor_refresh, editor_wait_for_idle through the bridge), then wait until its class cache names every first-party class_name. Use it after git or a formatter changes scripts beside an open editor; a checkout with no editor open runs import instead.',
  schema: z
    .object({
      paths: z
        .array(z.string())
        .default([])
        .describe(
          'Changed files, relative or res:// paths; default: those changed since --since, or a full rescan.',
        ),
      since: z
        .string()
        .optional()
        .describe(
          'Refresh every file the working tree changes from this Git revision itself (not from a merge base), untracked files included; default unused.',
        ),
      classWait: z.coerce
        .number()
        .nonnegative()
        .default(120)
        .describe('Seconds to wait for the class cache to name every class_name; default 120.'),
    })
    .strict(),
  positional: ['paths'],
  job: true,
  exclusive: true,
  dev: true,
  handler: (ctx, input) =>
    refreshEditor(
      ctx,
      input.paths.length > 0 ? input.paths : changedSince(ctx.ws, input.since),
      input.classWait * 1000,
    ),
})
