// mcp call: the toolkit's editor tools, called in order on this checkout's editor.
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { define, z } from '../core/operations.ts'
import { extensionPath } from '../mcp-extension/mcp-extension.ts'
import { requireEditorExtension } from '../mcp-extension/require-editor-extension.ts'
import { withSpill } from '../output/spill.ts'
import { callTargets } from './call-targets.ts'
import { checkCalls } from './check-calls.ts'
import { extensionRoutes } from './extension-routes.ts'
import { godotCall, godotCatalog } from './mcp.ts'

define({
  name: 'mcp call',
  description: `Call Godot editor tools in order through a bridge server of the toolkit's own, switching on each tool's group, on this checkout's editor only (a worktree's own, never the main checkout's); use it when the session has no native Godot MCP tools, or from a worktree, whose editor native tools don't reach. It checks each call's tool and argument keys against mcp catalog first, and stops at the first call that fails. A .tres resource's properties are set and saved with resource_write (execute_code reaches only a running game), as in --calls '{"name":"resource_write","arguments":{"file_path":"res://tuning.tres","properties":{"speed":4.0}}}'. godot-cli routes a resource_write that sets properties, and each node_set_property, through its toolkit extension (godot_cli_editor_resource_write for the first), ${extensionPath} and the helper scripts beside it, which setup installs in each checkout and the project gitignores; mcp call never writes it, and refuses such a call with SETUP_REQUIRED, before any change, while the checkout lacks it or holds an older copy (run godot-cli mcp addon --extension-only, which installs it alone, or setup). Through it, it refuses with INVALID_STATE, before any change, a resource the editor holds whose saved properties differ from the file on disk, a ShaderMaterial's unsaved uniform defaults aside (close and reopen what holds it so it reloads; editor_refresh doesn't, and saving the editor's copy loses the file's change), and with INVALID_VALUE a value that doesn't fit the type, resource class or enum values its property or shader uniform declares (a typed wrapper, a Godot literal such as "Color(1, 0, 0, 1)", an untagged {r, g, b, a}, or an array, fitted element by element for a packed or typed array, and an object, key by key and value by value for a typed dictionary such as Dictionary[String, int], whose JSON keys are read as its key type; an inline new resource's properties are fitted to its class the same way) or a Resource path that doesn't load; a uniform set to null un-pins it. A property typed by a script with no class_name is checked only against its engine base class (a typed array of one, against the script itself). A shader set in the same call declares the uniforms. In a .tres, it keeps a ShaderMaterial's saved shader_parameter/ lines to those it held, those set and those that aren't the shader's default (Godot writes every uniform's default on save); a binary .res keeps the pinned defaults. It fails with SAVE_FAILED naming each property the saved file doesn't hold as asked, having put the file and the editor's copy back as they were, and answers with extensionNote besides (a compatible newer copy, or null), each success keeping the toolkit's warnings (an ignored type for an existing file among them) and indexed. A missing file is created by the toolkit's resource_write from its type first. To clear an Object property, such as an AudioStreamPlayer3D's stream, to null, as the inspector's Clear does, call node_set_property with value null for one property (no batch, no : or / path), as in --calls '{"name":"node_set_property","arguments":{"node_path":"Player","property":"stream","value":null}}', then save the scene: the toolkit's own refuses null there with SET_FAILED, so godot-cli routes it through the same extension's godot_cli_editor_clear_property, which clears it undoably and refuses with INVALID_VALUE a property of another type. Every other node_set_property, single or batch, goes through the same extension's godot_cli_editor_set_property, which hands it to the toolkit's own once each value for a property holding a struct type (Vector3, Color, Transform3D and the like, on the node or down a sub-resource path such as shape:size) is checked: a Godot literal string such as "Vector3(0, 1.4, -0.5)" is read as one, and a value the toolkit would set as a zero is refused with its own SET_FAILED message before any set, a batch naming the entry and setting none of it. Every mcp call answers { results }, and its spill as alsoChanged: each file, by its path in the checkout, that changed while the calls ran and that no call's res:// argument names (its .uid or .import sidecar, a file under a named folder and godot-cli's .tmp/godot-cli state aside), which the text gives as also changed: N files and the list; saving a scene, the editor also saves each resource it holds as edited, a newer editor in its own format, so check each with git diff and restore those the change doesn't need. A failed call's details carry its spill too. A project in no Git repository tells no spill.`,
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
        .describe(
          'The calls to make, in order, in one bridge session; each --calls takes one call or an array of them as JSON.',
        ),
    })
    .strict(),
  job: true,
  exclusive: true,
  dev: true,
  handler: async (ctx, input) => {
    const catalog = await godotCatalog(ctx.ws.root)
    checkCalls(
      catalog.tools.map((tool) =>
        Object.assign(z.toJSONSchema(z.object(tool.inputSchema), { io: 'input' }), {
          name: tool.name,
        }),
      ),
      input.calls,
    )
    const routed = extensionRoutes(input.calls, (path) =>
      existsSync(join(ctx.ws.root, path.replace(/^res:\/\//u, ''))),
    )
    const extension =
      routed.probes.length === 0 ? {} : await requireEditorExtension(ctx, routed.probes)
    return {
      ...extension,
      ...(await withSpill(ctx.ws, callTargets(routed.calls), async () => ({
        results: await godotCall(ctx, routed.calls),
      }))),
    }
  },
})
