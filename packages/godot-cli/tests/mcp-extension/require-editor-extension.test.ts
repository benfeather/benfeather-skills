// The check an editor route makes on the project's extension: it writes nothing, refuses an absent,
// older or edited copy, and reuses a newer copy only when its registered commands take the calls.
import { afterEach, expect, it, vi } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import type { ProbeCall } from '../../src/mcp-extension/protocol-matches.ts'
import { requireEditorExtension } from '../../src/mcp-extension/require-editor-extension.ts'
import type { Call } from '../../src/mcp/mcp.ts'
import { rootContext } from '../support/admissions.ts'
import {
  cleanProjects,
  clear,
  clearCall,
  inspectCall,
  project,
  readCopy,
  registryReply,
  shipped,
  stamp,
  withVersion,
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

/**
 * The check on the project at root, for the calls given.
 * @param root - The root folder.
 * @param tools - The tools.
 * @returns The check on the project at root, for the calls given.
 */
const check = (root: string, tools: readonly ProbeCall[] = [clearCall]) =>
  requireEditorExtension(rootContext(workspace(root)), tools)

const older = stamp(withVersion(1))
const newer = stamp(shipped.replace(/^const VERSION := \d+$/mu, 'const VERSION := 999'))

it.each([
  ['lacks it', null],
  ['holds an older copy', older],
])(
  'refuses a checkout that %s, naming the extension-only install, and writes nothing',
  async (_case, copy) => {
    const { root, file } = project(copy)
    const refused = check(root)
    await expect(refused).rejects.toMatchObject({ code: 'SETUP_REQUIRED' })
    await expect(refused).rejects.toThrow('`godot-cli mcp addon --extension-only`')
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
  ['an edited older shipped copy', `${older}# local change\n`],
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

const inspect = { method: 'godot_cli_editor.inspect_scene' }

it('reuses a newer copy with compatible required and optional arguments for different tools', async () => {
  const { root, file } = project(newer)
  registered = [inspect, clear]
  const { extensionNote } = await check(root, [clearCall, inspectCall])
  expect(extensionNote).toContain('newer copy')
  expect(readCopy(file)).toBe(newer)
})

it.each([
  ['has a missing command', [inspect]],
  [
    'requires an unsent argument',
    [{ ...clear, input_schema: { ...clear.input_schema, required: ['missing'] } }],
  ],
  [
    'gives a sent argument a different type',
    [
      {
        ...clear,
        input_schema: {
          ...clear.input_schema,
          properties: { ...clear.input_schema.properties, property: { type: 'integer' } },
        },
      },
    ],
  ],
  ['puts a tool in an on-demand group', [{ ...clear, group: { keywords: ['clear'] } }]],
])('refuses a newer copy that %s', async (_case, commands) => {
  const { root, file } = project(newer)
  registered = commands
  await expect(check(root)).rejects.toMatchObject({
    code: 'EXTENSION_INCOMPATIBLE',
  })
  expect(readCopy(file)).toBe(newer)
})
