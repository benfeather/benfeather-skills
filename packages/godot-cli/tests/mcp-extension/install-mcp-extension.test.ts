import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { installMcpExtension } from '../../src/mcp-extension/install-mcp-extension.ts'
import { extensionPath } from '../../src/mcp-extension/mcp-extension.ts'
import {
  addon,
  mainOutcome,
  cleanProjects,
  project,
  readCopy,
  shipped,
  stamp,
  withVersion,
} from '../support/extension-project.ts'

afterEach(cleanProjects)

const newer = stamp(shipped.replace(/^const VERSION := \d+$/mu, 'const VERSION := 999'))

it('installs the current shipped source with a checksum trailer', async () => {
  const target = project(null)
  await installMcpExtension(target.root, addon)
  expect(readCopy(target.file)).toBe(stamp(shipped))
})

/**
 * Puts a folder at the script path.
 * @param file - The file.
 * @returns The text.
 */
function blockScript(file: string): string {
  mkdirSync(file, { recursive: true })
  return file
}

/**
 * Puts a file at the script's folder path.
 * @param file - The file.
 * @returns The text.
 */
function blockFolder(file: string): string {
  const folder = dirname(file)
  mkdirSync(dirname(folder), { recursive: true })
  writeFileSync(folder, '')
  return folder
}

it.each([
  ['script path', blockScript],
  ['folder path', blockFolder],
])(
  'rejects a blocked %s even with explicit opt-in and tells the caller to move it',
  async (_case, block) => {
    const { root, file } = project(null)
    const blocked = block(file)
    const install = installMcpExtension(root, { ...addon, replace: true })
    await expect(install).rejects.toMatchObject({ code: 'EXTENSION_PATH_BLOCKED' })
    await expect(install).rejects.toThrow(`entry at ${blocked}`)
    await expect(install).rejects.not.toThrow('--replace-extension')
  },
)

it('upgrades an older copy with CRLF and no final newline', async () => {
  const { root, file } = project(stamp(withVersion(1)).trimEnd().replaceAll('\n', '\r\n'))
  await expect(installMcpExtension(root, addon)).resolves.toContainEqual(
    expect.objectContaining({ found: 'older', installed: true }),
  )
  expect(readCopy(file)).toBe(stamp(shipped))
})

it.each([
  ['edited', 'extends Node\n'],
  ['newer', newer],
])(
  'reports skipping an %s offline copy and replaces it with explicit opt-in',
  async (_case, copy) => {
    const { root, file } = project(copy)
    const result = mainOutcome(await installMcpExtension(root, addon))
    expect(result?.note).toContain(extensionPath)
    expect(result?.note).toContain('mcp addon --extension-only --replace-extension')
    expect(readCopy(file)).toBe(copy)
    await installMcpExtension(root, { ...addon, replace: true })
    expect(readCopy(file)).toBe(stamp(shipped))
  },
)
