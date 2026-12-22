// How a run's plays start: the first in its turn, others joining it on what is free, and what an
// error in one does to the rest.
import { expect, it } from 'vitest'

import { playBeside, type Starts } from '../../src/scenario/play-beside.ts'
import { until } from '../support/fixtures.ts'

/**
 * Plays a test starts and ends by hand, with `engines` of them for the run's plays to take.
 * @param engines - How many plays may be under way at once, which the test may change.
 * @param engines.free - The count.
 * @returns The starts, what waited for a turn and joined, and what ends each play.
 */
function byHand(engines: { free: number }) {
  const ends = new Map<string, PromiseWithResolvers<string>>()
  const turns: string[] = []
  const joins: string[] = []
  const play = async (name: string): Promise<string> => {
    engines.free -= 1
    const end = Promise.withResolvers<string>()
    ends.set(name, end)
    try {
      return await end.promise
    } finally {
      ends.delete(name)
      engines.free += 1
    }
  }
  const starts: Starts<string, string> = {
    turn: async (name, begun) => {
      turns.push(name)
      begun()
      return play(name)
    },
    join: (name) => {
      if (engines.free <= 0) return Promise.resolve(undefined)
      joins.push(name)
      return Promise.resolve({ played: play(name) })
    },
    stop: () => {
      for (const end of ends.values()) end.reject(new Error('stopped by a sibling'))
    },
  }
  const playing = () => [...ends.keys()]
  const end = (name: string) => ends.get(name)?.resolve(`${name} played`)
  return { starts, turns, joins, playing, end, ends }
}

it('plays take what is free at once, and their results keep the order they were given in', async () => {
  const hand = byHand({ free: 3 })
  const all = playBeside(['a', 'b', 'c', 'd'], hand.starts)
  await until(() => hand.playing().length === 3)
  hand.end('c')
  await until(() => hand.playing().includes('d'))
  for (const name of ['d', 'b', 'a']) hand.end(name)
  const played = await all
  expect(played.map(({ value }) => value)).toEqual(['a played', 'b played', 'c played', 'd played'])
  expect(played.every(({ beside }) => beside)).toBe(true)
  expect(hand.turns).toEqual(['a'])
})

it('with room for one, the plays go one after another', async () => {
  const hand = byHand({ free: 1 })
  const all = playBeside(['a', 'b', 'c'], hand.starts)
  for (const name of ['a', 'b', 'c']) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each play follows the one before it
    await until(() => hand.playing().includes(name))
    expect(hand.playing()).toEqual([name])
    hand.end(name)
  }
  expect((await all).map(({ value }) => value)).toEqual(['a played', 'b played', 'c played'])
})

it('a play no sibling played during is not beside one', async () => {
  const hand = byHand({ free: 1 })
  const all = playBeside(['a'], hand.starts)
  await until(() => hand.playing().includes('a'))
  hand.end('a')
  expect(await all).toEqual([{ value: 'a played', beside: false }])
})

it('a play joins on what another run gives back while its siblings still play', async () => {
  const engines = { free: 1 }
  const hand = byHand(engines)
  const all = playBeside(['a', 'b'], hand.starts)
  await until(() => hand.playing().includes('a'))
  engines.free += 1
  await until(() => hand.playing().includes('b'))
  hand.end('a')
  hand.end('b')
  await all
  expect(hand.joins).toEqual(['b'])
})

it('an error in one stops the others, starts no more, and is what the run throws', async () => {
  const hand = byHand({ free: 2 })
  const all = playBeside(['a', 'b', 'c'], hand.starts)
  // Watched from the start, as it may end before the test asks.
  const ended = Promise.allSettled([all])
  await until(() => hand.playing().length === 2)
  hand.ends.get('b')?.reject(new Error('no engine'))
  await ended
  await expect(all).rejects.toThrow('no engine')
  expect(hand.playing()).toEqual([])
  expect([...hand.turns, ...hand.joins]).toEqual(['a', 'b'])
})

it('a play that could not be planned to join stops the ones under way', async () => {
  const hand = byHand({ free: 2 })
  const join = () => Promise.reject(new Error('no such recipe'))
  await expect(playBeside(['a', 'b'], { ...hand.starts, join })).rejects.toThrow('no such recipe')
  expect(hand.playing()).toEqual([])
})

it('a play that ends before it begins, as one refused its turn, starts no other', async () => {
  const hand = byHand({ free: 2 })
  const turn = () => Promise.reject(new Error('refused'))
  await expect(playBeside(['a', 'b'], { ...hand.starts, turn })).rejects.toThrow('refused')
  expect(hand.joins).toEqual([])
})
