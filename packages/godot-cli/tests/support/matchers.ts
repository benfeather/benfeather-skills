// Bun's string matchers, which the tests were written with, for Vitest.
import { expect } from 'vitest'

interface StringMatchers<R = unknown> {
  toStartWith: (prefix: string) => R
  toEndWith: (suffix: string) => R
}

declare module 'vitest' {
  interface Matchers<
    R extends void | Promise<void> = void | Promise<void>,
    T = unknown,
  > extends StringMatchers<R> {}
}

function stringMatcher(name: string, test: (actual: string, expected: string) => boolean) {
  return function (this: Readonly<{ isNot: boolean }>, actual: unknown, expected: string) {
    const pass = typeof actual === 'string' && test(actual, expected)
    return {
      pass,
      message: () =>
        `expected ${JSON.stringify(actual)} ${this.isNot ? 'not ' : ''}${name} ${JSON.stringify(expected)}`,
    }
  }
}

expect.extend({
  toStartWith: stringMatcher('to start with', (actual, prefix) => actual.startsWith(prefix)),
  toEndWith: stringMatcher('to end with', (actual, suffix) => actual.endsWith(suffix)),
})
