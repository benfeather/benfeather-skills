import { ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { isolation, onLinux, useFixtures, testLimitMs } from '../support/fixtures.ts'

await loadOperations()

// The real engine on a real headless sway: Godot's Wayland driver opens its window on the private
// display. It skips where no Godot or sway is on PATH; the dev shell, where CI's engine-tests job
// runs, gives it both, with lavapipe, and CI sets GODOT_CLI_ENGINE_TESTS so a sandbox that loses one fails here.
const missing = [
  ...(isolation ? [] : ['a network namespace']),
  ...[ownEnv()['GODOT'] ?? 'godot', 'sway'].filter((tool) => Bun.which(tool) === null),
]
const withSway = onLinux(missing.length === 0, missing.join(', '))
const required = ownEnv()['GODOT_CLI_ENGINE_TESTS'] === 'required'
const fixtures = useFixtures()

// Prints the display server and the window's size once a frame has drawn, then quits.
const probe = `extends SceneTree

var frames := 0

func _process(_delta: float) -> bool:
	frames += 1
	if frames == 3:
		print("WINDOW %s %s" % [DisplayServer.get_name(), root.get_texture().get_image().get_size()])
		quit()
	return false
`

it.runIf(required)('the Wayland engine test runs where GODOT_CLI_ENGINE_TESTS requires it', () => {
  expect(missing).toEqual([])
})

withSway(
  'a software run with display wayland opens a Wayland window at the size it asks for',
  async () => {
    const f = fixtures({ 'project.godot': 'config_version=5\n', 'probe.gd': probe })
    // Nix's sandbox has no sound server or card, where Godot's PulseAudio and ALSA drivers log errors
    const forward = ['--audio-driver', 'Dummy', '--resolution', '640x480', '--path', '.']
    const result = await execute(
      'engine run',
      {
        forward: [...forward, '-s', 'res://probe.gd'],
        render: 'software',
        display: 'wayland',
        grep: '^WINDOW',
        timeout: 20,
      },
      f.ws.root,
    )
    expect(result.error).toBeNull()
    expect(z.looseObject({ lines: z.array(z.string()) }).parse(result.data).lines).toEqual([
      'WINDOW Wayland (640, 480)',
    ])
  },
  testLimitMs,
)
