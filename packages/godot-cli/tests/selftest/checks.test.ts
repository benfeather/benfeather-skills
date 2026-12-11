import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { hasGpu } from '../../src/selftest/checks.ts'
import { useFolders } from '../support/temp-folders.ts'

const folder = useFolders('selftest-checks-')

describe('hasGpu', () => {
  /**
   * A Vulkan driver folder holding the files named.
   * @returns A Vulkan driver folder holding the files named.
   */
  function drivers(...files: readonly string[]): string {
    const made = folder()
    for (const file of files) writeFileSync(join(made, file), '{}\n')
    return made
  }

  it("finds NVIDIA's Vulkan driver in any of the folders", () => {
    expect(hasGpu({}, [join(folder(), 'missing'), drivers('nvidia_icd.json')])).toBe(true)
  })

  it('finds no GPU in folders without it, unless GODOT_CLI_VULKAN_GPU says there is one', () => {
    const folders = [join(folder(), 'missing'), drivers('lvp_icd.x86_64.json')]
    expect(hasGpu({}, folders)).toBe(false)
    expect(hasGpu({ GODOT_CLI_VULKAN_GPU: '' }, folders)).toBe(false)
    expect(hasGpu({ GODOT_CLI_VULKAN_GPU: '1' }, folders)).toBe(true)
  })
})
