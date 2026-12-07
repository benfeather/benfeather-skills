import { join } from 'node:path'

import { atomicJson, readJson } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { superviseProcess } from '../../src/workers/process.ts'
import { fixture } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

function checkout(): string {
  const f = fixture()
  fixtures.push(f)
  return f.ws.root
}

async function supervisedState(root: string, command: readonly string[]): Promise<string> {
  const request = join(root, 'request.json')
  const record = join(root, 'record.json')
  atomicJson(request, { name: 'task', command, cwd: root, log: join(root, 'task.log'), record })
  await superviseProcess(request, new AbortController().signal)
  return readJson<{ state: string }>(record).state
}

it('the process worker records whether its command passed, failed or never started', async () => {
  const root = checkout()
  expect(await supervisedState(root, [process.execPath, '-e', 'process.exit(0)'])).toBe('passed')
  expect(await supervisedState(root, [process.execPath, '-e', 'process.exit(3)'])).toBe('failed')
  expect(await supervisedState(root, [])).toBe('failed')
})
