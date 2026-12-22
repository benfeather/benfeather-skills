// Copies of one project that talk to each other: the engine runs a network run's command starts
// share its network and its checkout (#174).
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, vi } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { cliPath, fixture, inIsolation, testLimitMs } from '../support/fixtures.ts'

await loadOperations()

afterEach(() => {
  vi.unstubAllEnvs()
})

inIsolation(
  'two engine runs inside a network run play at once from one checkout, on its network',
  async () => {
    const f = fixture({ 'project.godot': '[application]\n' })
    try {
      const seen = join(f.ws.root, '.tmp/networks')
      const engine = join(f.ws.root, '.tmp/meeting-godot')
      // macOS has one network, which every run shares
      const network = process.platform === 'linux' ? 'readlink /proc/self/ns/net' : 'echo loopback'
      // Each copy notes its network, then ends only once both have: runs in turn would never meet.
      writeFileSync(
        engine,
        `#!/bin/sh
case "$*" in *script_runner.gd*) ;; *) exec ${fakeEngine(f.ws.root)} "$@" ;; esac
${network} >> ${seen}
for _ in $(seq 200); do [ "$(wc -l < ${seen})" -ge 3 ] && exit 0; sleep 0.05; done
exit 1
`,
      )
      chmodSync(engine, 0o755)
      writeFileSync(join(f.ws.root, 'copy.gd'), 'extends SceneTree\n')
      vi.stubEnv('GODOT', engine)
      const copy = `"${process.execPath}" "${cliPath}" engine run -- -s res://copy.gd`
      const script = `${network} > ${seen}; ${copy} & host=$!; ${copy}; joined=$?; wait $host && exit $joined`
      const result = await execute('network run', { forward: ['sh', '-c', script] }, f.ws.root)
      expect(result.error).toBeNull()
      const networks = readFileSync(seen, 'utf8').trim().split('\n')
      expect(networks).toHaveLength(3)
      expect(new Set(networks).size).toBe(1)
    } finally {
      f.close()
    }
  },
  testLimitMs,
)
