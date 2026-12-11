import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  atomicJson,
  ToolError,
  requireSuccess,
  run,
  type ProcessOptions,
} from '@benfeather-skills/engine-runtime'

import { config, dependencyFile } from '../core/config.ts'
import { editorWriteStamp } from '../core/context.ts'
import { define, z, type Context, jobOf } from '../core/operations.ts'
import { entryPointPath } from '../entry-point.ts'
import type { Call, Report, Request } from '../workers/mcp.ts'

export type { Call } from '../workers/mcp.ts'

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
/**
 * How long the relay waits for one call's result: past the extension's tool timeout (120 s), so the
 * editor ends a slow call before the relay gives up on it.
 */
const callTimeoutMs = 130_000

const configured = (value: string | undefined): value is string =>
  value !== undefined && value !== ''

// The upstream's own zod copy builds its input schemas, so they are told by their shape, not class.
const zodSchema = z.custom<z.ZodType>(
  (value) => typeof value === 'object' && value !== null && '_zod' in value,
)
const upstreamCatalog = z.object({
  ALL_TOOL_DEFS: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      inputSchema: z.record(z.string(), zodSchema),
    }),
  ),
})
const upstreamGroups = z.object({
  GROUPS: z.array(z.object({ name: z.string(), tools: z.array(z.string()) })),
})

export async function godotCatalog(
  _root?: string,
): Promise<{ tools: UpstreamDefinition[]; groups: Group[] }> {
  // The pinned upstream publishes its catalogue. This also works when its tools/list conversion fails.
  const catalog = upstreamCatalog.parse(
    await import(dependencyFile('@npgamedev/godot-mcp-server', 'registration/catalogue.js')),
  )
  const groups = upstreamGroups.parse(
    await import(dependencyFile('@npgamedev/godot-mcp-server', 'groups/groupCatalogue.js')),
  )
  return { tools: catalog.ALL_TOOL_DEFS, groups: groups.GROUPS }
}

/**
 * The groups that hold the tools the calls name.
 * @param groups - The groups.
 * @param calls - The calls.
 * @returns The groups that hold the tools the calls name.
 */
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
const toolFailed = (report: Readonly<Report>) =>
  new ToolError('MCP_TOOL_FAILED', report.error ?? 'MCP call failed.', report)

/**
 * A session's request and result files, the first pair in the job not yet used.
 * @param directory - The directory.
 * @returns A session's request and result files, the first pair in the job not yet used.
 */
function sessionFiles(directory: string): { request: string; output: string } {
  for (let session = 1; ; session++) {
    const request = join(directory, `mcp_request_${session}.json`)
    if (!existsSync(request))
      return { request, output: join(directory, `mcp_result_${session}.json`) }
  }
}

/** The relay's report as its result file holds it (workers/mcp.ts's Report). */
const reportFile = z.object({
  ok: z.boolean(),
  results: z.array(z.object({ name: z.string(), result: z.unknown() })),
  error: z.string().optional(),
  attempted: z.string().optional(),
  tools: z.unknown().optional(),
})

/**
 * The relay's report, or undefined when it wrote none, was cut off while writing it or wrote
 * something else.
 * @param output - The output.
 * @returns The relay's report, or undefined when it wrote none, was cut off while writing it or
 *   wrote something else.
 */
function readReport(output: string): Report | undefined {
  if (!existsSync(output)) return undefined
  try {
    return reportFile.safeParse(JSON.parse(readFileSync(output, 'utf8'))).data
  } catch {
    return undefined
  }
}

/**
 * What cut the relay short (what run threw, as an abort or MEMORY_LIMIT, or its timeout), if any.
 * @param command - The command.
 * @param options - Its options.
 * @returns What cut the relay short.
 */
async function relayRun(command: readonly string[], options: ProcessOptions): Promise<unknown> {
  try {
    const result = await run(command, options)
    if (result.timedOut) requireSuccess(result)
    return undefined
  } catch (error) {
    return error
  }
}

/**
 * A cause's code and message, as a failure's details carry it.
 * @param cut - Where to cut.
 * @returns A cause's code and message, as a failure's details carry it.
 */
function causeOf(cut: unknown): { code: string; message: string } {
  if (cut === undefined) return { code: 'NO_REPORT', message: 'The relay wrote no report.' }
  if (cut instanceof ToolError) return { code: cut.code, message: cut.message }
  return cut instanceof Error
    ? { code: cut.name, message: cut.message }
    : { code: 'ABORTED', message: typeof cut === 'string' ? cut : 'The run was stopped.' }
}

/**
 * The session's results when every call answered. Otherwise MCP_TOOL_FAILED when the relay reported
 * a failure and ended by itself, else MCP_TRANSPORT_FAILED; both carry the report's results and
 * attempted call when it wrote one.
 * @param report - The report.
 * @param cut - Where to cut.
 * @param log - The log file.
 * @returns The session's results when every call answered.
 */
function bridgeResults(report: Report | undefined, cut: unknown, log: string): unknown {
  if (report?.ok === true) return report.results
  if (report !== undefined && cut === undefined) throw toolFailed(report)
  const cause = causeOf(cut)
  throw new ToolError('MCP_TRANSPORT_FAILED', `The MCP bridge was cut short: ${cause.message}`, {
    ...report,
    log,
    cause,
  })
}

/**
 * Makes the calls in order in one bridge session. Once the relay starts, a failure is
 * MCP_TOOL_FAILED or MCP_TRANSPORT_FAILED, a cancel and the memory limit included.
 * @param ctx - The operation's context.
 * @param calls - The calls.
 * @returns What it gives.
 */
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
  // Each session has its own files, so a session that writes no report can't read an earlier one's.
  const { request, output } = sessionFiles(jobOf(ctx).directory)
  atomicJson(request, {
    command: process.execPath,
    // --project binds the server to this checkout: without it, a toolkit run from another checkout
    // of the repository would serve the toolkit's own checkout, and reach that checkout's editor.
    args: [entryPointPath('cli'), '--project', ctx.ws.root, 'mcp', 'serve', 'godot'],
    cwd: ctx.ws.root,
    groups: callGroups(catalog.groups, calls),
    calls: [...calls],
    callTimeoutMs,
  } satisfies Request)
  const cut = await relayRun([process.execPath, entryPointPath('workers/mcp'), request, output], {
    cwd: ctx.ws.root,
    env: ctx.env,
    signal: ctx.signal,
    log,
    // Discovery and each call may take the whole call timeout.
    timeoutMs: 90_000 + (calls.length + 1) * callTimeoutMs,
  })
  const report = readReport(output)
  if (report !== undefined) jobOf(ctx).artifact(output)
  return bridgeResults(report, cut, log)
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
