// Godot's embedded mode, which draws a run on macOS with no window: what each version needs for it.
import { ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { embeddedArgs, embeddedVersion } from '../../src/engine/mac-embedded.ts'
import { drawnProject } from '../support/drawn-project.ts'
import { onPlatform } from '../support/platform.ts'

const { signal } = new AbortController()

it('Godot 4.8 is given the window and editor its embedded mode asks for, and an older one not', () => {
  const older = embeddedArgs('4.7.2')
  expect(older).not.toContain('--wid')
  expect(embeddedArgs('4.8.0')).toEqual(older.concat('--wid', '1', '--editor-pid', '1'))
})

it('only a run drawn on macOS asks for the version of its Godot', async () => {
  const { ws } = drawnProject()
  const engines = { ...ownEnv() }
  const ask = (platform: NodeJS.Platform, render: 'gpu' | 'headless') =>
    onPlatform(platform, () => embeddedVersion({ ws, signal, env: engines }, render))
  expect(await ask('darwin', 'gpu')).toBe('4.7.0')
  expect(await ask('darwin', 'headless')).toBeUndefined()
  expect(await ask('linux', 'gpu')).toBeUndefined()
})
