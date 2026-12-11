// The toolkit's resource_write answers success for a value it never wrote: a Godot literal string
// or an untagged {r, g, b, a} reaches set() as it came, which a typed property refuses and a
// ShaderMaterial replaces with the uniform's default at save (benfeather/dotfiles#121, #139). So
// mcp call sends each property write to godot-cli's extension, which fits each value to its type,
// keeps a ShaderMaterial's saved parameters to those it held and those set, and fails naming each
// property the saved file doesn't hold as asked.
import type { ProbeCall } from '../mcp-extension/protocol-matches.ts'
import type { Call } from '../workers/mcp.ts'

/** The extension's command godot_cli_editor.resource_write, its dot made an underscore. */
const writeTool = 'godot_cli_editor_resource_write'

/** What the extension's write is checked against when a newer copy is installed. */
const probe: ProbeCall = { name: writeTool, arguments: { file_path: '', properties: {} } }

/**
 * The calls one resource_write becomes.
 * @param call - The call.
 * @param exists - The exists.
 * @returns The calls one resource_write becomes.
 */
function routeOne(call: Call, exists: (path: string) => boolean): Call[] {
  const { properties, ...rest } = call.arguments
  const path = call.arguments['file_path']
  const sets = typeof properties === 'object' && properties !== null
  if (typeof path !== 'string' || !sets || Object.keys(properties).length === 0) return [call]
  const write = { name: writeTool, arguments: { file_path: path, properties } }
  // The toolkit creates a missing file from its type; the extension then sets its properties.
  if (!exists(path)) return [{ name: call.name, arguments: rest }, write]
  // The extension warns that an existing file keeps its own type, as the toolkit does.
  const type = call.arguments['type']
  return [type === undefined ? write : { ...write, arguments: { ...write.arguments, type } }]
}

/**
 * Routes each resource_write that sets properties through the extension's write.
 *
 * @param calls - The calls mcp call was given.
 * @param exists - Whether a res:// path names a file in the checkout.
 * @returns The calls to make, and the extension calls to check a newer installed copy against: none
 *   when no call goes to the extension, which then needn't be installed.
 */
export function resourceWriteRoute(
  calls: readonly Call[],
  exists: (path: string) => boolean,
): { readonly calls: readonly Call[]; readonly probes: readonly ProbeCall[] } {
  const routed = calls.flatMap((call) =>
    call.name === 'resource_write' ? routeOne(call, exists) : [call],
  )
  return { calls: routed, probes: routed.some(({ name }) => name === writeTool) ? [probe] : [] }
}
