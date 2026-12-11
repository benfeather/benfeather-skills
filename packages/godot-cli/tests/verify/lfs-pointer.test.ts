import { expect, it } from 'vitest'

import { parseLfsPointer } from '../../src/verify/lfs-pointer.ts'

const oid = 'a'.repeat(64)
const pointer = (...extra: readonly string[]) =>
  ['version https://git-lfs.github.com/spec/v1', ...extra, `oid sha256:${oid}`, 'size 12', ''].join(
    '\n',
  )

it('reads the object a pointer names', () => {
  expect(parseLfsPointer(pointer())).toEqual({ oid, size: 12, extended: false })
})

it('marks a pointer with extensions, which only git-lfs can resolve', () => {
  expect(parseLfsPointer(pointer(`ext-0-foo sha256:${'b'.repeat(64)}`))).toMatchObject({
    extended: true,
  })
})

it("reads no object from text that isn't a pointer or only looks like one", () => {
  for (const text of [
    'png bytes\n',
    pointer().trimEnd(),
    `${pointer()}trailing\n`,
    pointer().replace('size 12', ''),
  ])
    expect(parseLfsPointer(text)).toBeUndefined()
})
