import { afterEach, expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import '../../src/assets/converters.ts'
import { fixture } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function converters(configured: boolean) {
  const f = fixture({
    'asset_tools/converters/echo.py': "import sys\nprint('converted', *sys.argv[1:])\n",
    'asset_tools/converters/notes.txt': 'not a converter\n',
    'asset_tools/other.py': 'print(1)\n',
  })
  cleanup.push(f.close)
  const settings = configured ? { assets: { converters: 'asset_tools/converters' } } : {}
  f.write('godot-dev.json', JSON.stringify({ version: 1, devShell: 'none', ...settings }))
  return (script: string, forward: readonly string[] = []) =>
    execute('assets run', { script, forward }, f.ws.root)
}

it('assets run takes only a Python or GDScript converter inside the configured folder', async () => {
  const unconfigured = converters(false)
  expect((await unconfigured('asset_tools/converters/echo.py')).error?.code).toBe(
    'FEATURE_NOT_CONFIGURED',
  )
  const run = converters(true)
  expect((await run('asset_tools/other.py')).error?.code).toBe('FEATURE_NOT_CONFIGURED')
  expect((await run('asset_tools/converters/notes.txt')).error?.code).toBe('INVALID_ARGUMENT')
})

it.skipIf(Bun.which('python3') === null)(
  'assets run runs a Python converter with its own arguments',
  async () => {
    const result = await converters(true)('asset_tools/converters/echo.py', ['a', 'b'])
    expect(result.ok).toBe(true)
    expect(result.data).toMatchObject({ exitCode: 0, output: 'converted a b\n' })
  },
)
