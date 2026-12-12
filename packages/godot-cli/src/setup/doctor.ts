import {
  gpuDriverProblem,
  gpuPool,
  listJobs,
  ToolError,
  memoryPool,
  unsettled,
  poolReport,
} from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import { diskReport, emptyWorktrees } from '../core/disk.ts'
import { editorPids, registryEditors } from '../core/editors.ts'
import { godotPool } from '../core/engine-limits.ts'
import { devEnvironment } from '../core/dev-shell.ts'
import { define, z, type Context } from '../core/operations.ts'
import { importReadiness } from '../import/state.ts'
import { capabilities, safeguards } from './doctor-probes.ts'
import { extensionHealth } from './extension-health.ts'

/**
 * The checkout's report (see the operation's description); a missing binary names the commands
 * that install it on `platform`, and a missing Godot fails GODOT_NOT_FOUND with the report as its
 * details.
 * @param ctx - The checkout, and the environment its binaries are found in.
 * @param platform - The OS whose install commands a missing binary names.
 * @returns The report.
 */
export async function doctor(ctx: Context, platform: NodeJS.Platform): Promise<unknown> {
  const found = await capabilities(ctx, platform)
  const editor = editorPids(ctx.ws)
  const driverProblem = gpuDriverProblem()
  const report = {
    workspace: ctx.ws,
    capabilities: found,
    editor: {
      pids: editor,
      registry: registryEditors(ctx.ws),
      accessible:
        (!config(ctx.ws).editor.mainCheckoutOnly || !ctx.ws.isWorktree) && editor.length > 0,
    },
    safeguards: safeguards(ctx),
    imports: importReadiness(ctx.ws),
    mcpExtension: extensionHealth(ctx.ws),
    jobs: listJobs(ctx.ws)
      .filter((job) => unsettled(job))
      .map((job) =>
        job.waiting
          ? { id: job.id, operation: job.operation, waiting: job.waiting }
          : { id: job.id, operation: job.operation },
      ),
    slots: poolReport(ctx.ws, godotPool(ctx.ws)),
    gpu: poolReport(ctx.ws, gpuPool()),
    gpuDriverProblem: driverProblem ?? null,
    engineMemory: poolReport(ctx.ws, memoryPool()),
    emptyWorktrees: emptyWorktrees(ctx.ws),
    disk: diskReport(ctx.ws),
  }
  if ('install' in found.godot) throw new ToolError('GODOT_NOT_FOUND', found.godot.reason, report)
  return report
}

define({
  name: 'doctor',
  description:
    "Report the checkout (main or worktree), runtime versions, capabilities (Godot, and the profile's GDScript format and lint commands, found where the gate and engine runs take them, the dev shell when the checkout enters one, else PATH, each with from and path; a dev shell not built yet, or a stale flake.lock, reports them unavailable with the reason, never missing, as doctor never builds the shell or updates the lock, though Nix may fetch a locked input's source missing from the store), this checkout's editor and active safeguards (memory among them: the GB available, the floor under which engine runs wait for memory, then fail LOW_MEMORY, the limit of one Godot process and whether a systemd scope backs it or the watchdog stands alone), its import cache's readiness and fix (imports), naming under postImportScripts each post-import script whose own bytes changed since its last import, godot-cli's toolkit extension (mcpExtension: needed when the project has the toolkit add-on; then its standing, absent, older, current, newer or edited, whether git ignores addons/godot_cli_mcp/ (ignored, as setup writes it in each checkout), and next, the fix, when it is missing, older or edited, or tracked or not ignored, naming the .gitignore line, /addons/godot_cli_mcp), its running jobs (each waiting for Godot slots or the memory floor says so), and the machine's Godot slot pool every checkout shares: its size, free slots, and who holds or waits for them by checkout, command and job, a holder whose process died shown stale until the next launch reclaims its slots. Each grant is a file holding its process's pid and identity, in ~/.cache/godot-cli/slots/<main checkout>-<hash>/ (under $XDG_CACHE_HOME when set; ENGINE_RUNTIME_STATE_DIR replaces the slots folder); emptyWorktrees, the registered worktrees whose folder is empty, which `worktree remove` prunes; and disk: the GB free, and under disk.warnGB (default 20) a warning with what uses the space (the main checkout's job store, its .tmp/evidence/ and the other worktrees, each with its size). A binary it can't find (Godot, gdformat and gdlint where they are looked for, ffmpeg and magick from PATH, and on Linux Xvfb and sway) carries install, the commands that install it on this OS, each enough alone and never run; a missing Godot fails GODOT_NOT_FOUND with the report as its details. Read-only. Start a session with it.",
  schema: z
    .object({
      dev: z
        .boolean()
        .default(false)
        .describe(
          "Probe every tool inside the dev shell, taken only when built already (never built nor its lock updated here, though Nix may fetch a locked input's source missing from the store; an unbuilt shell fails DEVSHELL_UNAVAILABLE); default checks the current environment, and the gate tools where the gate runs them.",
        ),
    })
    .strict(),
  handler: async (ctx, input) =>
    doctor(
      input.dev ? { ...ctx, env: await devEnvironment(ctx.ws, { readOnly: true }) } : ctx,
      process.platform,
    ),
})
