import { describe, expect, it } from 'vitest'

import { operations } from '../../src/core/operations.ts'
import { describeSpike, median, readTrace, spikes, steps, summary } from '../../src/scene/motion.ts'
import { traceChannels, traceReport } from '../../src/scene/trace.ts'
import { defined } from '../support/fixtures.ts'
import { staged } from '../support/scene-staged.ts'

/**
 * A trace row: x runs smoothly but for a jump at frame 5, and `still` blips at frame 7.
 * @param frame - The frame.
 * @returns A trace row.
 */
function traceRow(frame: number): string {
  const x = frame * 0.1 + (frame >= 5 ? 1 : 0)
  return `${frame},${frame / 60},${x},${frame === 7 ? 1 : 0}`
}

describe('scene trace', () => {
  it('splits each channel into its node and every comma-separated property', () => {
    expect(traceChannels(['Enemy/Body:position:y', '.:rotation, scale'])).toEqual([
      { node: 'Enemy/Body', prop: 'position:y' },
      { node: '.', prop: 'rotation' },
      { node: '.', prop: 'scale' },
    ])
    expect(() => traceChannels(['position'])).toThrow(
      expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
    )
  })

  it('steps an angle the short way round its wrap', () => {
    expect(steps({ name: 'r', values: [179, -179, 179], wrap: 360 })).toEqual([2, -2])
  })

  it('finds the one jump in smooth motion, and any step in a still channel', () => {
    const csv = [
      'frame,time,x,still',
      ...Array.from({ length: 10 }, (_, frame) => traceRow(frame)),
    ].join('\n')
    const { frames, channels } = readTrace(csv, {})
    const found = spikes(frames, channels, 6)
    expect(found.map((spike) => [spike.frame, spike.channel])).toEqual([
      [5, 'x'],
      [7, 'still'],
      [8, 'still'],
    ])
    expect(describeSpike(defined(found[0]))).toBe('frame 5  x  step +1.1 (11x median |step| 0.1)')
    expect(describeSpike(defined(found[1]))).toContain('from still')
    expect(summary(defined(channels[0]))).toBe('x  min 0  max 1.9  mean 0.95  median |step| 0.1')
  })

  it('reports the run, each channel and its spikes from the CSV the runner wrote', () => {
    const text = ['frame,time,x,still', ...Array.from({ length: 10 }, (_, f) => traceRow(f))].join(
      '\n',
    )
    const csv = { path: '/job/trace.csv', text }
    const asked = { frames: 10, physics: false, spike: 6 }
    const report = traceReport(staged({}), csv, asked)
    expect(report.csv).toBe(csv.path)
    expect(report.channels).toHaveLength(2)
    expect(report.spikes).toBeGreaterThan(0)
    expect(report.shown).toHaveLength(report.spikes)
    expect(report.shown[0]).toContain('frame 5')
    const physics = traceReport(staged({}), csv, { ...asked, physics: true, fixedFps: 50 }).run
    expect(physics).not.toBe(report.run)
    expect(physics).toContain('50')
  })

  it('steps the angle columns the runner marks the short way round', () => {
    // An angle turning 4 degrees a frame through the wrap at 180.
    const rows = Array.from(
      { length: 10 },
      (_, f) => `${f},${f / 60},${((350 + 4 * f) % 360) - 180}`,
    )
    const csv = { path: 'trace.csv', text: ['frame,time,r', ...rows].join('\n') }
    const asked = { frames: 10, physics: false, spike: 6 }
    const wrapped = staged({ columns: [{ name: 'r', wrap: '360' }] })
    expect(traceReport(staged({}), csv, asked).spikes).toBeGreaterThan(0)
    expect(traceReport(wrapped, csv, asked).spikes).toBe(0)
  })
})

describe('scene trace numbers', () => {
  it('takes the middle step, or the mean of the two either side of it, and 0 of none', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 3, 2])).toBe(2.5)
    expect(median([])).toBe(0)
  })

  it('reads an empty cell or a short row as no value, and an empty CSV as no channels', () => {
    const { channels } = readTrace('frame,time,x,y\n0,0,,1\n1,0.1,2\n', {})
    expect(channels.map((channel) => channel.values)).toEqual([
      [Number.NaN, 2],
      [1, Number.NaN],
    ])
    expect(readTrace('', {})).toEqual({ frames: [], channels: [] })
    expect(summary({ name: 'gone', values: [Number.NaN], wrap: 0 })).toBe('gone  no numeric values')
  })

  it('orders spikes on one frame by channel, skips a channel with no steps, and counts frames without numbers', () => {
    const jump = (name: string) => ({ name, values: [0, 0, 0, 5], wrap: 0 })
    const blank = { name: 'blank', values: [Number.NaN, Number.NaN], wrap: 0 }
    const found = spikes([], [jump('b'), blank, jump('a')], 6)
    expect(found.map((spike) => [spike.frame, spike.channel])).toEqual([
      [3, 'a'],
      [3, 'b'],
    ])
  })

  it('says how many spikes there were when it shows only the first', () => {
    const shown = Array.from({ length: 20 }, (_, index) => `frame ${index}`)
    const data = { csv: 'trace.csv', run: 'r', channels: [], spikes: 25, shown }
    const text = operations.get('scene trace')?.text?.(data) ?? ''
    expect(text).toContain('spikes: 25, the first 20')
    const all = operations.get('scene trace')?.text?.({ ...data, spikes: 20 }) ?? ''
    expect(all).toContain('spikes: 20\n')
  })
})
