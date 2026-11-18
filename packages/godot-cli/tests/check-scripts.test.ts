import { afterEach, expect, it } from 'vitest'

import '../src/operations/check-scripts.ts'
import { execute } from '../src/core/operations.ts'
import { fixture } from './fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/** Checks a.gd in a project whose formatter passes and whose lint prints `report` and fails. */
function lintFailing(report: string) {
  const f = fixture({
    'a.gd': 'extends Node\n\n\nstatic func long(a: int) -> int:\n\tvar s := "x"\n\treturn a\n',
  })
  cleanup.push(f.close)
  const lint = ['sh', '-c', `printf '%s\\n' '${report}'; exit 1`, 'lint']
  f.write(
    'godot-dev.json',
    JSON.stringify({ version: 1, devShell: 'none', format: { gdscript: ['true'], lint } }),
  )
  return execute('check scripts', { files: ['a.gd'] }, f.ws.root)
}

it('names each func line the lint finds over-long, as the formatter joined it', async () => {
  const result = await lintFailing(
    'a.gd:4: Error: line too long (max-line-length)\na.gd:5: Error: line too long (max-line-length)',
  )
  expect(result.error?.message).toContain('joined the signature at a.gd:4 past')
  expect(result.error?.message).not.toContain('a.gd:5')
})

it('leaves the lint failure as it is when no func line is over-long', async () => {
  const result = await lintFailing('a.gd:5: Error: line too long (max-line-length)')
  expect(result.error?.code).toBe('PROCESS_FAILED')
  expect(result.error?.message).not.toContain('joined the signature')
})
