// Independent work run at once: its results keep the items' order, and a failure ends it cleanly.
import { expect, it } from 'vitest'

import { sideBySide } from '../../src/core/side-by-side.ts'

/**
 * Work that takes some turns of the event loop.
 * @param count - How many.
 */
async function turns(count: number): Promise<void> {
  if (count === 0) return
  await Promise.resolve()
  await turns(count - 1)
}

it('runs no more than the limit at once, and gives the results in the order of the items', async () => {
  let underWay = 0
  let most = 0
  const ended: number[] = []
  const results = await sideBySide(
    [3, 1, 2, 0],
    async (length) => {
      underWay += 1
      most = Math.max(most, underWay)
      await turns(length * 5)
      ended.push(length)
      underWay -= 1
      return `took ${length}`
    },
    2,
  )
  expect(results).toEqual(['took 3', 'took 1', 'took 2', 'took 0'])
  expect(ended[0]).toBe(1)
  expect(most).toBe(2)
})

it('after a failure waits for the work under way, starts no more, and throws the earliest', async () => {
  const ended: string[] = []
  const work = async (item: string) => {
    if (item === 'second') throw new Error('second failed')
    await turns(10)
    ended.push(item)
    if (item === 'first') throw new Error('first failed')
  }
  await expect(sideBySide(['first', 'second', 'third', 'fourth'], work, 3)).rejects.toThrow(
    'first failed',
  )
  expect(ended).toEqual(['first', 'third'])
})
