import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { config, dependencyFile, toolRoot } from '../core/config.ts'
import { atomicJson, editorWriteStamp, readJson, localPath, ToolError } from '../core/context.ts'
import { configureMcpHosts } from '../core/mcp-config.ts'
import { define, z, type Context } from '../core/operations.ts'
import { requireSuccess, run } from '../core/process.ts'
import { formatFiles } from './format.ts'

/** A tool the pinned Godot MCP server defines, as its catalogue lists it. */
export interface UpstreamDefinition {
  name: string
  description: string
  inputSchema: z.ZodRawShape
}
/** A group of the server's tools, which discover_tools switches on together. */
export interface Group {
  readonly name: string
  readonly tools: readonly string[]
}
export interface Call {
  readonly name: string
  readonly arguments: Readonly<Record<string, unknown>>
}
interface BridgeResponse {
  ok: boolean
  results: unknown
  error?: string
}

const configured = (value: string | undefined): value is string =>
  value !== undefined && value !== ''

export async function godotCatalog(
  _root?: string,
): Promise<{ tools: UpstreamDefinition[]; groups: Group[] }> {
  // The pinned upstream publishes its catalogue. This also works when its tools/list conversion fails.
  const catalog = (await import(
    dependencyFile('@npgamedev/godot-mcp-server', 'registration/catalogue.js')
  )) as { ALL_TOOL_DEFS: UpstreamDefinition[] }
  const groups = (await import(
    dependencyFile('@npgamedev/godot-mcp-server', 'groups/groupCatalogue.js')
  )) as { GROUPS: Group[] }
  return { tools: catalog.ALL_TOOL_DEFS, groups: groups.GROUPS }
}

/** The groups that hold the tools the calls name. */
function callGroups(groups: readonly Group[], calls: readonly Call[]): string[] {
  return [
    ...new Set(
      calls.flatMap((call) =>
        groups.filter((group) => group.tools.includes(call.name)).map((group) => group.name),
      ),
    ),
  ]
}

const bridgeLog = (ctx: Context) => ctx.job?.log('godot_mcp') ?? join(ctx.ws.state, 'mcp.log')
const toolFailed = (response: Readonly<BridgeResponse>) =>
  new ToolError('MCP_TOOL_FAILED', response.error ?? 'MCP call failed.', response)

/**
 * The calls' results from the adapter's result file, or the failure it reports; check fails on the
 * adapter's exit, after a result's own failure.
 */
function bridgeResults(ctx: Context, output: string, log: string, check: () => unknown): unknown {
  if (!existsSync(output)) {
    check()
    throw new ToolError('MCP_TRANSPORT_FAILED', 'MCP transport returned no result.', { log })
  }
  const response = readJson<BridgeResponse>(output)
  ctx.job!.artifact(output)
  if (!response.ok) throw toolFailed(response)
  check()
  return response.results
}

export async function godotCall(ctx: Context, calls: readonly Call[]): Promise<unknown> {
  if (config(ctx.ws).editor.mainCheckoutOnly && ctx.ws.isWorktree)
    throw new ToolError(
      'EDITOR_MAIN_CHECKOUT_ONLY',
      'Godot MCP calls belong to the main checkout; worktree calls must not reach its editor.',
      { mainRoot: ctx.ws.mainRoot },
    )
  atomicJson(editorWriteStamp(ctx.ws), { at: Date.now(), calls: calls.map((c) => c.name) })
  const catalog = await godotCatalog(ctx.ws.root)
  const log = bridgeLog(ctx)
  const request = join(ctx.job!.directory, 'mcp_request.json')
  const output = join(ctx.job!.directory, 'mcp_result.json')
  atomicJson(request, {
    command: process.execPath,
    // --project binds the server to this checkout: without it, a toolkit run from another checkout
    // of the repository would serve the toolkit's own checkout, and reach that checkout's editor.
    args: [join(toolRoot, 'cli.ts'), '--project', ctx.ws.root, 'mcp', 'serve', 'godot'],
    cwd: ctx.ws.root,
    groups: callGroups(catalog.groups, calls),
    calls,
  })
  const processResult = await run(['node', join(toolRoot, 'workers/mcp.ts'), request, output], {
    cwd: ctx.ws.root,
    env: ctx.env,
    signal: ctx.signal,
    log,
    timeoutMs: 90_000 + calls.length * 60_000,
  })
  return bridgeResults(ctx, output, log, () => requireSuccess(processResult))
}

export async function blenderCheck(ctx: Context): Promise<unknown> {
  const assets = config(ctx.ws).assets
  const project = assets?.blenderProject
  const probe = assets?.blenderProbe
  if (!configured(project) || !configured(probe))
    throw new ToolError(
      'FEATURE_NOT_CONFIGURED',
      'Configure assets.blenderProject and assets.blenderProbe first.',
    )
  localPath(ctx.ws, project, true)
  localPath(ctx.ws, probe, true)
  requireSuccess(
    await run(['uv', 'sync', '--project', project, '--frozen', '--no-dev', '--quiet'], {
      cwd: ctx.ws.root,
      env: ctx.env,
      signal: ctx.signal,
      timeoutMs: 300000,
    }),
  )
  const { privateCommand } = await import('../core/environment.ts')
  return requireSuccess(
    await run(
      privateCommand([
        'uv',
        'run',
        '--project',
        project,
        '--frozen',
        '--no-dev',
        '--offline',
        'python',
        '-I',
        probe,
      ]),
      {
        cwd: ctx.ws.root,
        env: ctx.env,
        signal: ctx.signal,
        log: ctx.job!.log('blender_mcp'),
        timeoutMs: 180000,
      },
    ),
  )
}

define({
  name: 'mcp catalog',
  description:
    "List the pinned Godot MCP server's tools and their input schemas without starting a bridge; use it to find a tool's arguments before mcp call.",
  schema: z
    .object({
      tool: z
        .string()
        .optional()
        .describe('One tool to describe, such as editor_refresh; default lists every tool.'),
    })
    .strict(),
  positional: ['tool'],
  handler: async (ctx, input) => {
    const catalog = await godotCatalog(ctx.ws.root)
    const selected = configured(input.tool)
      ? catalog.tools.filter((t) => t.name === input.tool)
      : catalog.tools
    if (selected.length === 0) throw new ToolError('MCP_TOOL_NOT_FOUND', `No tool ${input.tool}`)
    return selected.map((tool) => ({
      name: tool.name,
      description: tool.description.split('\n')[0],
      inputSchema: z.toJSONSchema(z.object(tool.inputSchema), { io: 'input' }),
    }))
  },
})
define({
  name: 'mcp call',
  description:
    "Call Godot editor tools in order through a bridge server of the toolkit's own, switching on each tool's group, on this checkout's editor only (a worktree's own, never the main checkout's); use it when the session has no native Godot MCP tools, or from a worktree, whose editor native tools don't reach. It stops at the first call that fails.",
  schema: z
    .object({
      calls: z
        .array(
          z
            .object({
              name: z.string().describe('The Godot MCP tool to call, such as editor_refresh.'),
              arguments: z
                .record(z.string(), z.unknown())
                .default({})
                .describe("The tool's arguments, as mcp catalog lists them; default none."),
            })
            .strict(),
        )
        .min(1)
        .describe('The calls to make, in order, in one bridge session.'),
    })
    .strict(),
  job: true,
  exclusive: true,
  dev: true,
  handler: (ctx, input) => godotCall(ctx, input.calls),
})

define({
  name: 'blender check',
  description:
    'Install the pinned Blender MCP server and check it end to end against a headless Blender; use it after changing the Blender project.',
  schema: z.object({}).strict(),
  job: true,
  dev: true,
  handler: blenderCheck,
})

export async function installMcp(ctx: Context): Promise<unknown> {
  const installed = configureMcpHosts(ctx.ws)
  await formatFiles(ctx, { files: installed.files, changed: false, check: false })
  return installed
}

define({
  name: 'mcp install',
  description:
    'Register the repo and Fallow MCP servers in shared .mcp.json (also read by current VS Code), Cursor and Codex project configs, keeping existing servers and settings. Does not create duplicate .vscode/mcp.json entries; use it when a host lacks the servers.',
  schema: z.object({}).strict(),
  exclusive: true,
  handler: installMcp,
})
