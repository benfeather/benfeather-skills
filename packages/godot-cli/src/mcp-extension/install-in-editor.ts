// Installs godot-dev's toolkit extension through the open editor, for the routes that call it.
import { ToolError } from 'dev-runtime'

import type { Context } from '../core/operations.ts'
import { callResults } from '../mcp/call-results.ts'
import { godotCall, type Call } from '../mcp/mcp.ts'
import { installMcpExtension, type ExtensionScripts } from './install-mcp-extension.ts'
import type { ProbeCall } from './protocol-matches.ts'

/** The calls that write and compile the extension in the editor. */
function extensionCalls(scripts: ExtensionScripts): Call[] {
  return [
    ...scripts.map(({ path, source }) => ({
      name: 'script_write',
      arguments: { file_path: `res://${path}`, content: source },
    })),
    {
      name: 'editor_refresh',
      arguments: { file_paths: scripts.map(({ path }) => `res://${path}`) },
    },
    { name: 'editor_wait_for_idle', arguments: { timeout_ms: 30_000 } },
    ...scripts.map(({ path }) => ({
      name: 'script_check',
      arguments: { file_path: `res://${path}` },
    })),
  ]
}

/** Throws when a script_check reports a script of the install doesn't compile in this editor. */
function assertCompiles(results: unknown, scripts: ExtensionScripts): void {
  const checks = (callResults.safeParse(results).data ?? []).filter(
    (entry) => entry.name === 'script_check',
  )
  // The batch checks the scripts in order, so the nth script_check result is the nth script's.
  if (checks.length !== scripts.length)
    throw new ToolError(
      'EXTENSION_INVALID',
      `The editor returned ${checks.length} script_check results for the extension's ${scripts.length} scripts, so which compile is unknown.`,
    )
  const failed = checks
    .map((entry, index) => ({
      path: scripts[index]?.path,
      text: entry.result?.content[0]?.text ?? '{}',
    }))
    .find(({ text }) => /"valid":\s*false/u.test(text))
  if (failed !== undefined)
    throw new ToolError(
      'EXTENSION_INVALID',
      `${failed.path} doesn't compile in this editor; its script_check said: ${failed.text}`,
    )
}

/**
 * Installs godot-dev's toolkit extension in the checkout's open editor when absent or a recognised
 * older copy, and has the editor compile and register it.
 *
 * @param ctx - The operation's context, whose editor the bridge reaches.
 * @param tools - The extension calls the caller will make: a newer installed copy must take them.
 * @returns The scripts installed, and a note naming each compatible newer copy, or null.
 * @throws EXTENSION_INVALID when a script of the install doesn't compile in the editor.
 */
export async function installInEditor(
  ctx: Context,
  tools: readonly ProbeCall[],
): Promise<{
  readonly extensionInstalled: readonly string[]
  readonly extensionNote: string | null
}> {
  const extension = await installMcpExtension(ctx.ws.root, {
    kind: 'editor',
    tools,
    // A new extension registers its tool when the toolkit next lists extensions, which a fresh
    // bridge session does as it connects: the install and the calls that use it are two sessions.
    installAndCompile: async (scripts) => {
      assertCompiles(await godotCall(ctx, extensionCalls(scripts)), scripts)
    },
    refreshExtensions: () => godotCall(ctx, [{ name: 'extensions_refresh', arguments: {} }]),
  })
  const newer = extension.filter(({ found }) => found === 'newer')
  return {
    extensionInstalled: extension.filter(({ installed }) => installed).map(({ path }) => path),
    extensionNote:
      newer.length === 0
        ? null
        : newer.map(({ path }) => `${path} has a compatible newer copy.`).join(' '),
  }
}
