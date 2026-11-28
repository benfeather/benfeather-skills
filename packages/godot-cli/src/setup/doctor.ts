import { gpuPool, listJobs, memoryPool, unsettled, poolReport } from 'dev-runtime'

import { config } from '../core/config.ts'
import { diskReport } from '../core/disk.ts'
import { editorPids, registryEditors } from '../core/editors.ts'
import { godotPool } from '../core/engine-limits.ts'
import { devEnvironment, emptyWorktrees } from '../core/environment.ts'
import { callContract, define, operations, z, type Context } from '../core/operations.ts'
import { importReadiness } from '../import/state.ts'
import { capabilities, safeguards } from './doctor-probes.ts'
import { extensionHealth } from './extension-health.ts'

async function doctor(ctx: Context): Promise<unknown> {
  const found = await capabilities(ctx)
  const editor = editorPids(ctx.ws)
  return {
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
      .map((job) => ({
        id: job.id,
        operation: job.operation,
        ...(job.waiting ? { waiting: job.waiting } : {}),
      })),
    slots: poolReport(ctx.ws, godotPool(ctx.ws)),
    gpu: poolReport(ctx.ws, gpuPool()),
    engineMemory: poolReport(ctx.ws, memoryPool()),
    emptyWorktrees: emptyWorktrees(ctx.ws),
    disk: diskReport(ctx.ws),
  }
}

define({
  name: 'doctor',
  description:
    "Report the checkout (main or worktree), runtime versions, capabilities (the profile's GDScript format and lint commands found where the gate runs them, the dev shell when the checkout enters one, else PATH, each with from and path; a dev shell not built yet, or a stale flake.lock, reports them unavailable with the reason, as doctor never builds the shell or updates the lock, though Nix may fetch a locked input's source missing from the store), this checkout's editor and active safeguards (memory among them: the GB available, the floor under which engine runs wait for memory, then fail LOW_MEMORY, the limit of one Godot process and whether a systemd scope backs it or the watchdog stands alone), its import cache's readiness and fix (imports), naming under postImportScripts each post-import script whose own bytes changed since its last import, godot-dev's toolkit extension (mcpExtension: needed when the project has the toolkit add-on; then its standing, absent, older, current, newer or edited, whether git tracks all of addons/godot_dev_mcp/, and next, the fix, when it is missing, older, edited or untracked), its running jobs (each waiting for Godot slots or the memory floor says so), and the machine's Godot slot pool every checkout shares: its size, free slots, and who holds or waits for them by checkout, command and job, a holder whose process died shown stale until the next launch reclaims its slots. Each grant is a file holding its process's pid and identity, in ~/.cache/godot-dev/slots/<main checkout>-<hash>/ (under $XDG_CACHE_HOME when set; GODOT_DEV_SLOTS_DIR replaces the slots folder); emptyWorktrees, the registered worktrees whose folder is empty, which `worktree remove` prunes; and disk: the GB free, and under disk.warnGB (default 20) a warning with what uses the space (the main checkout's job store, its .tmp/evidence/ and the other worktrees, each with its size); read-only. Start a session with it.",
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
    doctor(input.dev ? { ...ctx, env: await devEnvironment(ctx.ws, { readOnly: true }) } : ctx),
})

define({
  name: 'catalog',
  description: `List every operation with its description, input schema and whether it runs as a job, takes the checkout lease or enters the dev shell. ${callContract}`,
  schema: z.object({}).strict(),
  handler: () =>
    [...operations.values()].map((op) => ({
      name: op.name,
      description: op.description,
      inputSchema: z.toJSONSchema(op.schema, { io: 'input' }),
      job: op.job,
      exclusive: op.exclusive,
      dev: op.dev,
    })),
})
