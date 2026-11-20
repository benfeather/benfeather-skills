// The selftest's verdicts on a command's data: each returns what is wrong, or null when it holds.

/** Shots each with a size and a luminance spread showing it is no blank image. */
export function drawnShots(count: number) {
  return (data: unknown): string | null => {
    const shots = (data as { shots?: string[] }).shots ?? []
    if (shots.length !== count) return `${shots.length} shots, wanted ${count}`
    const blank = shots.filter((shot) => {
      const spread = /std ([\d.]+)/u.exec(shot)?.[1]
      return spread === undefined || Number(spread) < 1
    })
    return blank.length > 0 ? `blank: ${blank.join(' | ')}` : null
  }
}

/** One non-blank shot, drawn by a renderer other than the llvmpipe software one. */
export function drawnOnGpu(data: unknown): string | null {
  return String((data as { renderer?: string }).renderer).includes('llvmpipe')
    ? 'drew on llvmpipe, not the GPU'
    : drawnShots(1)(data)
}

/** The trace's spikes: exactly one, position.x's, at the box's jump. */
export function oneJump(data: unknown): string | null {
  const { spikes, shown } = data as { spikes: number; shown: string[] }
  const jump = shown.find((line) => line.includes('Spinner.position.x'))
  if (jump === undefined || !/^frame 4[45] /u.test(jump))
    return `no jump at frame 44 or 45: ${shown.join(' | ')}`
  return spikes === 1 ? null : `${spikes} spikes, wanted 1: ${shown.join(' | ')}`
}

type Rig = {
  skeletons?: { bones: { name: string; parent: string; global: number[] }[] }[]
  attachments?: { bone: string }[]
}
type Diff = { diff?: { onlyOurs?: string[]; largest?: { track: string; max: number }[] }[] }
type Clips = { clips?: { root: { bone: string; ground: number; turn: number } | null }[] }

const near = (value: number, want: number, within: number) => Math.abs(value - want) < within

/** The figure's hand, under its hips 0.5 m out and 1.25 m up, and the grip on it. */
export function figureRig(data: unknown): string | null {
  const rig = data as Rig
  const hand = rig.skeletons?.[0]?.bones.find((bone) => bone.name === 'Hand')
  if (hand?.parent !== 'Hips') return `Hand's parent is ${hand?.parent ?? 'missing'}, wanted Hips`
  if (hand.global.join(',') !== '0.5,1.25,0')
    return `Hand at ${hand.global.join(',')}, wanted 0.5,1.25,0`
  return rig.attachments?.[0]?.bone === 'Hand' ? null : 'no attachment on Hand'
}

/** The walks' comparison: the hips' rotation only here, and their position 1 m apart at most. */
export function walkDiff(data: unknown): string | null {
  const [pair] = (data as Diff).diff ?? []
  if (pair?.onlyOurs?.join() !== 'Skeleton3D:Hips (rotation)')
    return `only here: ${pair?.onlyOurs?.join() ?? 'none'}, wanted the hips' rotation`
  const [largest] = pair.largest ?? []
  return largest?.track === 'Skeleton3D:Hips (position)' && near(largest.max, 1, 0.01)
    ? null
    : `largest difference ${JSON.stringify(largest)}, wanted the hips' position by 1 m`
}

/** The clips' first root travel, when it is the hips' 2 m walk turning 90 degrees. */
export function hipsWalk(data: unknown): string | null {
  const [clip] = (data as Clips).clips ?? []
  const root = clip?.root
  if (root?.bone !== 'Hips') return `root bone ${root?.bone ?? 'none'}, wanted Hips`
  return near(root.ground, 2, 0.01) && near(Math.abs(root.turn), 90, 0.5)
    ? null
    : `hips moved ${root.ground} m and turned ${root.turn} deg, wanted 2 m and 90`
}
