// The check an editor route makes on the project's extension: it writes nothing, refuses an absent,
// older or edited copy, and reuses a newer copy only when its registered commands take the calls.
import { afterEach, expect, it, vi } from 'vitest'

import type { Context } from '../../src/core/operations.ts'
import type { ProbeCall } from '../../src/mcp-extension/protocol-matches.ts'
import { requireEditorExtension } from '../../src/mcp-extension/require-editor-extension.ts'
import type { Call } from '../../src/mcp/mcp.ts'
import {
  cleanProjects,
  inspectCall,
  project,
  readCopy,
  registryReply,
  replace,
  replaceCall,
  saveCall,
  shipped,
  stamp,
  string,
  unversioned,
} from '../support/extension-project.ts'

/** The commands the fake editor's extensions_refresh lists. */
let registered: readonly unknown[] = []
vi.mock(import('../../src/mcp/mcp.ts'), async (original) => ({
  ...(await original()),
  godotCall: vi.fn<(ctx: unknown, batch: readonly Call[]) => Promise<unknown>>(() =>
    Promise.resolve(registryReply(registered)),
  ),
}))

afterEach(() => {
  registered = []
  cleanProjects()
})

/** The check on the project at root, for the calls given. */
const check = (root: string, tools: readonly ProbeCall[] = [replaceCall]) =>
  requireEditorExtension({ ws: { root } } as unknown as Context, tools)

const newer = stamp(shipped.replace(/^const VERSION := \d+$/mu, 'const VERSION := 999'))

it.each([
  ['lacks it', null],
  ['holds an older copy', unversioned],
])(
  'refuses a checkout that %s, naming the extension-only install, and writes nothing',
  async (_case, copy) => {
    const { root, file } = project(copy)
    const refused = check(root)
    await expect(refused).rejects.toMatchObject({ code: 'SETUP_REQUIRED' })
    await expect(refused).rejects.toThrow('`godot-dev mcp addon --extension-only`')
    expect(readCopy(file)).toBe(copy)
  },
)

it('passes a current copy without asking the editor', async () => {
  registered = [{ method: 'none' }]
  const { root } = project(stamp(shipped))
  await expect(check(root)).resolves.toEqual({ extensionNote: null })
})

it.each([
  ['an unrecognised file', 'extends Node\n'],
  ['an edited older shipped copy', `${unversioned}\n# local change\n`],
  ['an edited current copy', `# local change\n${stamp(shipped)}`],
  ['an edited stamped copy claiming a higher version', `const VERSION := 999\n${stamp(shipped)}`],
  ['an unmarked copy claiming a higher version', `const VERSION := 999\n${shipped}`],
])('refuses %s', async (_case, copy) => {
  const { root, file } = project(copy)
  const refused = check(root)
  await expect(refused).rejects.toMatchObject({ code: 'EXTENSION_UNRECOGNISED' })
  await expect(refused).rejects.toThrow(file)
  await expect(refused).rejects.toThrow('mcp addon --extension-only --replace-extension')
  expect(readCopy(file)).toBe(copy)
})

const save = {
  method: 'godot_dev_editor.save_scene',
  input_schema: {
    type: 'object',
    properties: { scene: string, node_path: string, new_scene: string, replacement: string },
    required: ['scene', 'node_path', 'new_scene', 'replacement'],
  },
}
const inspect = { method: 'godot_dev_editor.inspect_scene' }

it('reuses a newer copy with compatible required and optional arguments for different tools', async () => {
  const { root, file } = project(newer)
  registered = [inspect, save, replace]
  const { extensionNote } = await check(root, [replaceCall, saveCall, inspectCall])
  expect(extensionNote).toContain('newer copy')
  expect(readCopy(file)).toBe(newer)
})

it.each([
  ['has a missing command', [replace]],
  [
    'requires an unsent argument',
    [replace, { ...save, input_schema: { ...save.input_schema, required: ['missing'] } }],
  ],
  [
    'gives a sent argument a different type',
    [
      replace,
      {
        ...save,
        input_schema: {
          ...save.input_schema,
          properties: { ...save.input_schema.properties, replacement: { type: 'integer' } },
        },
      },
    ],
  ],
  ['puts a tool in an on-demand group', [replace, { ...save, group: { keywords: ['save'] } }]],
])('refuses a newer copy that %s', async (_case, commands) => {
  const { root, file } = project(newer)
  registered = commands
  await expect(check(root, [replaceCall, saveCall])).rejects.toMatchObject({
    code: 'EXTENSION_INCOMPATIBLE',
  })
  expect(readCopy(file)).toBe(newer)
})
