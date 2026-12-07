import { expect, it } from 'vitest'

import { pidNamespace } from '../src/index.ts'
import { observable } from '../src/observable.ts'
import { elsewhere, namespaces } from './foreign-job.ts'

it('a process recorded in this pid namespace, or by a record that predates them, is observable', () => {
  expect(observable({ namespace: pidNamespace() })).toBe(true)
  expect(observable({})).toBe(true)
})

it.skipIf(!namespaces)('a process recorded in another pid namespace is not observable', () => {
  expect(observable({ namespace: elsewhere })).toBe(false)
})
