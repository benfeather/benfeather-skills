// The check an editor route makes before it calls godot-dev's toolkit extension: the checkout holds
// the extension as setup installs it, since a call never writes it into the working tree.
import { dirname } from 'node:path'

import { ToolError } from 'dev-runtime'

import type { Context } from '../core/operations.ts'
import { godotCall } from '../mcp/mcp.ts'
import { extensionStanding } from './extension-standing.ts'
import { extensionRecovery } from './install-mcp-extension.ts'
import { extensionPath } from './mcp-extension.ts'
import { extensionProtocolMatches, type ProbeCall } from './protocol-matches.ts'

/** The extension's folder in a project. */
const folder = dirname(extensionPath)

/**
 * Requires the checkout to hold godot-dev's toolkit extension at the shipped version, or a newer
 * copy whose registered commands take the calls the route will make; writes nothing.
 *
 * @param ctx - The operation's context, whose editor a newer copy's check reaches.
 * @param tools - The extension calls the caller will make: a newer copy must take them.
 * @returns A note naming each compatible newer copy, or null.
 * @throws SETUP_REQUIRED when a script of the extension is missing or older, naming godot-dev mcp
 *   addon --extension-only; EXTENSION_UNRECOGNISED for an edited copy; EXTENSION_INCOMPATIBLE when
 *   a newer copy's registered commands don't take the calls.
 */
export async function requireEditorExtension(
  ctx: Context,
  tools: readonly ProbeCall[],
): Promise<{ readonly extensionNote: string | null }> {
  const { scripts } = extensionStanding(ctx.ws.root)
  const edited = scripts.find(({ found }) => found === 'edited')
  if (edited !== undefined)
    throw new ToolError(
      'EXTENSION_UNRECOGNISED',
      `${edited.file} differs from the shipped extension. ${extensionRecovery}`,
    )
  const newer = scripts.filter(({ found }) => found === 'newer').map(({ path }) => path)
  if (newer.length > 0) {
    const registered = await godotCall(ctx, [{ name: 'extensions_refresh', arguments: {} }])
    if (!extensionProtocolMatches(registered, tools))
      throw new ToolError(
        'EXTENSION_INCOMPATIBLE',
        `${newer.join(', ')} require compatible editor commands for ${tools.map(({ name }) => name).join(', ')}. ${extensionRecovery}`,
      )
    return { extensionNote: newer.map((path) => `${path} has a compatible newer copy.`).join(' ') }
  }
  const lacking = scripts.filter(({ found }) => found === 'absent' || found === 'older')
  if (lacking.length > 0)
    throw new ToolError(
      'SETUP_REQUIRED',
      `This call goes through godot-dev's toolkit extension, ${folder}/, which this checkout ${lacking.every(({ found }) => found === 'absent') ? 'lacks' : 'holds an older copy of'} (${lacking.map(({ path }) => path).join(', ')}). Run \`godot-dev mcp addon --extension-only\`, which installs it alone (\`godot-dev setup\` does too, after its LFS pull and before its import), then commit ${folder}/ so every checkout has it, and call again.`,
      { lacking: lacking.map(({ path, found }) => ({ path, found })) },
    )
  return { extensionNote: null }
}
