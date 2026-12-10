// The toolkit's node_set_property sets a value before it checks it: a value its check then calls
// dropped, such as a Godot literal string for a Vector3, has already stored a zero on a sub-resource
// path ("shape:size"), which it leaves, and batch mode answers success with the entry's failure
// inside (benfeather/dotfiles#442). So mcp call sends each node_set_property to godot-cli's
// extension, which reads a struct property's literal into the toolkit's tagged form and refuses,
// with the toolkit's own SET_FAILED message, a value it would set as a zero, before it hands the
// call to the toolkit's own node.set_property. The zero left on a sub-resource path is upstream
// https://github.com/NPGameDev/godot-mcp-toolkit/issues/159, its fix:
// https://github.com/NPGameDev/godot-mcp-toolkit/pull/160; once the pinned release has it, the
// extension's refusal before the set can go, though its literal reading stays. Batch success with
// failed entries is upstream's intent (callers read `failed`), so a batch is checked whole here.
import type { ProbeCall } from '../mcp-extension/protocol-matches.ts'
import type { Call } from '../workers/mcp.ts'

/** The extension's command godot_cli_editor.set_property, its dot made an underscore. */
const setTool = 'godot_cli_editor_set_property'

/** What the extension's set is checked against when a newer copy is installed. */
const probe: ProbeCall = { name: setTool, arguments: { node_path: '', property: '', batch: [] } }

/**
 * Routes each node_set_property through the extension's set, with its arguments as they came.
 *
 * @param calls - The calls mcp call was given, a null's clear already routed.
 * @returns The calls to make, and the extension calls to check a newer installed copy against: none
 *   when no call goes to the extension.
 */
export function nodeSetRoute(calls: readonly Call[]): {
  readonly calls: readonly Call[]
  readonly probes: readonly ProbeCall[]
} {
  const routed = calls.map((call) =>
    call.name === 'node_set_property' ? { name: setTool, arguments: call.arguments } : call,
  )
  return { calls: routed, probes: routed.some(({ name }) => name === setTool) ? [probe] : [] }
}
