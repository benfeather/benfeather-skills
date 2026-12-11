// Every refusal an output gives names its fix: an agent reading one alone knows what flag to pass
// or path to name instead.
import { symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { sheetImages } from '../../src/image/sheet-images.ts'
import { outputPath, type OutputRequest } from '../../src/output/output-path.ts'
import { videoOutput } from '../../src/scenario/video.ts'
import { useFixtures } from '../support/fixtures.ts'
import { namesFix, refusal } from '../support/refusals.ts'

const make = useFixtures()

/**
 * A checkout holding a tracked image, a folder of shots and an evidence copy.
 * @returns A checkout holding a tracked image, a folder of shots and an evidence copy.
 */
const project = () =>
  make({ 'art/a.png': '', 'shots/a.png': '', '.tmp/evidence/a.png': '', 'notes.md': '' })

/**
 * The refusal of `request` in a fresh project.
 * @param request - The request.
 * @param prepare - The prepare.
 * @returns The refusal of `request` in a fresh project.
 */
function refused(request: Partial<OutputRequest>, prepare?: (root: string) => void): string {
  const { ws } = project()
  prepare?.(ws.root)
  const asked = { asked: 'art/a.png', name: 'a.png', kind: 'file', overwrite: false } as const
  return refusal(() => outputPath({ ws }, { ...asked, ...request }))
}

/** Every refusal, each triggered through its interface. */
const messages: Readonly<Record<string, () => string>> = {
  'outputPath: an existing file outside .tmp/': () => refused({}),
  'outputPath: a folder holding files outside .tmp/': () =>
    refused({ asked: 'shots', kind: 'folder' }),
  'outputPath: a folder output asked at a file': () =>
    refused({ asked: 'notes.md', kind: 'folder' }),
  "outputPath: a file a record doesn't own": () =>
    refused({
      asked: '.tmp/evidence/a.png',
      owned: { paths: [], fix: 'pass a distinct --as, or delete it from the evidence folder' },
    }),
  'outputPath: a path outside the checkout': () => refused({ asked: '../elsewhere.png' }),
  'outputPath: a path through a symlink out of the checkout': () =>
    refused({ asked: 'linked/a.png' }, (root) => {
      symlinkSync(tmpdir(), join(root, 'linked'))
    }),
  'outputPath: a shell path outside the checkout': () =>
    refused({ asked: '/elsewhere/a.png', relativeTo: 'shell' }),
  'sheetImages: an output that is one of its images': () => {
    const { ws } = project()
    const ctx = { ws, env: {}, signal: new AbortController().signal }
    return refusal(() =>
      sheetImages(ctx, ['.tmp/evidence/a.png'], join(ws.root, '.tmp/evidence/a.png')),
    )
  },
  'videoOutput: a path with another extension': () => {
    const { ws } = project()
    return refusal(() => videoOutput({ ws }, { video: '.tmp/a.avi', overwrite: false }, 'pair'))
  },
}

it.each(Object.entries(messages))('%s names its fix', (_, message) => {
  const text = message()
  expect(text).not.toBe('')
  expect(text).toMatch(namesFix)
})
