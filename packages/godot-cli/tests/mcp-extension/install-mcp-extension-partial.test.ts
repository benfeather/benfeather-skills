// An offline write that fails partway, as a full disk does: the rollback puts the script back even
// though its bytes are neither the prior copy nor godot-cli's.
import { basename } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { installMcpExtension } from '../../src/mcp-extension/install-mcp-extension.ts'
import {
  addon,
  bundleWithHelper,
  cleanProjects,
  project,
  readCopy,
  stamp,
} from '../support/extension-project.ts'

/** The file name whose next write stops halfway with ENOSPC; none when null. */
let truncating: string | null = null

vi.mock(import('node:fs'), async (original) => {
  const fs = await original()
  const writeFileSync = vi.fn<typeof fs.writeFileSync>((file, data, options) => {
    if (typeof file !== 'string' || basename(file) !== truncating || !Buffer.isBuffer(data)) {
      fs.writeFileSync(file, data, options)
      return
    }
    truncating = null
    fs.writeFileSync(file, data.subarray(0, data.length / 2))
    throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
  })
  return { ...fs, default: { ...fs, writeFileSync }, writeFileSync }
})

afterEach(() => {
  truncating = null
  cleanProjects()
})

it('puts back a script whose offline write stopped partway', async () => {
  const older = stamp('const VERSION := 1\n')
  const { root, file } = project(older)
  const { bundle } = bundleWithHelper()
  truncating = basename(file)
  await expect(installMcpExtension(root, addon, bundle)).rejects.toMatchObject({ code: 'ENOSPC' })
  expect(readCopy(file)).toBe(older)
})
