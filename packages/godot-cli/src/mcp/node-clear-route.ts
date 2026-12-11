// The toolkit's node_set_property refuses null for an Object-typed property with SET_FAILED: Godot
// reads a cleared Object property back as a null Object, not Nil, which its set check takes for a
// dropped value. So mcp call sends a node_set_property of null to godot-cli's extension, which
// clears the property undoably, as the inspector's Clear does. Upstream issue:
// https://github.com/NPGameDev/godot-mcp-toolkit/issues/156, its fix:
// https://github.com/NPGameDev/godot-mcp-toolkit/pull/157. Once the pinned release has the fix,
// remove this route and the extension's clear_property.
import type { ProbeCall } from '../mcp-extension/protocol-matches.ts'
import type { Call } from '../workers/mcp.ts'

/** The extension's command godot_cli_editor.clear_property, its dot made an underscore. */
const clearTool = 'godot_cli_editor_clear_property'

/** What the extension's clear is checked against when a newer copy is installed. */
const probe: ProbeCall = { name: clearTool, arguments: { node_path: '', property: '' } }

/**
 * The clear one call becomes, or the call itself: a batch, a sub-property path or a value aside.
 * @param call - The call.
 * @returns The clear one call becomes, or the call itself.
 */
function routeOne(call: Call): Call {
  const { node_path: node, property, value, batch } = call.arguments
  const isClear =
    call.name === 'node_set_property' &&
    value === null &&
    batch === undefined &&
    typeof node === 'string' &&
    typeof property === 'string' &&
    !/[:/]/u.test(property)
  return isClear ? { name: clearTool, arguments: { node_path: node, property } } : call
}

/**
 * Routes each node_set_property of null to one property through the extension's clear.
 *
 * @param calls - The calls mcp call was given.
 * @returns The calls to make, and the extension calls to check a newer installed copy against: none
 *   when no call goes to the extension.
 */
export function nodeClearRoute(calls: readonly Call[]): {
  readonly calls: readonly Call[]
  readonly probes: readonly ProbeCall[]
} {
  const routed = calls.map((call) => routeOne(call))
  return { calls: routed, probes: routed.some(({ name }) => name === clearTool) ? [probe] : [] }
}
