import { expect, it } from 'vitest'

import { copyCommand } from '../../src/scenario/copies.ts'
import { onPlatform } from '../support/platform.ts'
import { work } from '../support/scenario-work.ts'

it("a run's drawn copies open no window on macOS, and its headless ones are left as they are", async () => {
  const mixed = { ...work('', {}), render: 'gpu' as const, headlessClients: true as const }
  const command = (platform: NodeJS.Platform, role: string) =>
    onPlatform(platform, () => copyCommand(mixed, 'godot', role))
  expect(await command('darwin', 'host')).toContain('--embedded')
  expect(await command('darwin', 'client')).not.toContain('--embedded')
  const newer = { ...mixed, engineVersion: '4.8.0' }
  expect(await onPlatform('darwin', () => copyCommand(newer, 'godot'))).toContain('--wid')
  expect(await command('linux', 'host')).not.toContain('--embedded')
})
