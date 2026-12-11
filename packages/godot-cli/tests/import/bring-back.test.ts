// An import that can't bring its cache back into the checkout fails, as the filesystem refused it.
import { chmodSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, vi } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { inNamespace, useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()

inNamespace(
  "an import whose cache can't be written back fails with the filesystem's refusal, restoring the .import files",
  async () => {
    const imported = '[remap]\ndest_files=["res://.godot/imported/a.png-x.ctex"]\n'
    const f = setup({
      'project.godot': 'config_version=5\n',
      'a.png': 'png',
      'a.png.import': imported,
    })
    const cache = join(f.ws.root, '.godot')
    // The engine imports, then the checkout's cache turns read-only before the copy back.
    const wrapper = `#!/bin/sh\n'${fakeEngine(f.ws.root)}' "$@"\ncode=$?\nchmod 555 '${cache}'\nexit $code\n`
    f.write('.tmp/locking-godot', wrapper)
    chmodSync(join(f.ws.root, '.tmp/locking-godot'), 0o755)
    vi.stubEnv('GODOT', join(f.ws.root, '.tmp/locking-godot'))
    try {
      const result = await execute('import', {}, f.ws.root)
      expect(result.error?.message).toMatch(/EACCES|permission denied/iu)
      expect(readFileSync(join(f.ws.root, 'a.png.import'), 'utf8')).toBe(imported)
    } finally {
      chmodSync(cache, 0o755)
      vi.unstubAllEnvs()
    }
  },
)
