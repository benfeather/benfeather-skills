// Temporary (#214): starts many private displays at once, one variable per mode, and has a client
// reach each through the socket file, as Godot does from its own network namespace. Each Xvfb has a
// screen width of its own, so a client also notices another server answering on its number.
import { mkdtempSync, writeFileSync, chmodSync, statSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { withDisplay } = await import('../../packages/godot-cli/src/engine/private-display.ts')
const seconds = Number(process.env['STRESS_SECONDS'] ?? 20)
const lanes = Number(process.env['STRESS_LANES'] ?? 12)
const real = Bun.which('Xvfb')!
const bin = mkdtempSync(join(tmpdir(), 'stress-'))
writeFileSync(
  join(bin, 'Xvfb'),
  `#!/usr/bin/env bash
args=("$@"); for i in "\${!args[@]}"; do [[ \${args[i]} == 1920x1080x24 ]] && args[i]="\${STRESS_WIDTH}x100x24"; done
case "$STRESS_WRAP" in net) exec unshare -rn ${real} "\${args[@]}" ;; *) exec ${real} "\${args[@]}" ;; esac
`,
)
chmodSync(join(bin, 'Xvfb'), 0o755)

/** The width of the screen the server behind the socket file reports, or why it can't be reached. */
const screenWidth = (number: string) =>
  new Promise<string>((resolve) => {
    const socket = connect(`/tmp/.X11-unix/X${number}`)
    let got = Buffer.alloc(0)
    socket.once('connect', () =>
      socket.write(Buffer.from([0x6c, 0, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
    )
    socket.on('data', (data) => {
      got = Buffer.concat([got, data])
      if (got.length < 8 || got.length < 8 + got.readUInt16LE(6) * 4) return
      const screen = 40 + ((got.readUInt16LE(24) + 3) & ~3) + got.readUInt8(29) * 8
      resolve(got[0] === 1 ? String(got.readUInt16LE(screen + 20)) : `refused ${got[0]}`)
      socket.destroy()
    })
    socket.once('error', (error) => resolve((error as NodeJS.ErrnoException).code ?? 'error'))
    socket.once('close', () => resolve('closed'))
  })

let width = 200
const inode = (number: string) =>
  statSync(`/tmp/.X11-unix/X${number}`, { throwIfNoEntry: false })?.ino
type Kind = 'kill' | 'term' | 'sway' | 'net'
async function one(kind: Kind, tally: Map<string, number>) {
  const count = (key: string) => tally.set(key, (tally.get(key) ?? 0) + 1)
  if (kind === 'sway') {
    await withDisplay(
      {
        render: 'software',
        display: 'wayland',
        env: process.env,
        signal: new AbortController().signal,
      },
      () => Bun.sleep(100 + Math.random() * 400),
    )
    return count('sway runs')
  }
  const mine = (width = width >= 30000 ? 200 : width + 1)
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env['PATH']}`,
    STRESS_WIDTH: String(mine),
    STRESS_WRAP: kind,
  }
  const probe = async (number: string, label: string) => {
    const first = inode(number)
    await Bun.sleep(Math.random() * 400)
    const seen = await screenWidth(number)
    const ok = seen === String(mine)
    count(
      `${label} ${ok ? 'kept' : `LOST (${/^\d+$/.test(seen) ? 'another server' : seen}${inode(number) === first ? '' : ', socket replaced'})`}`,
    )
  }
  if (kind !== 'term')
    return withDisplay({ render: 'software', env, signal: new AbortController().signal }, (d) =>
      probe(String(d['DISPLAY']).slice(1), kind),
    )
  const child = Bun.spawn(
    ['Xvfb', '-displayfd', '1', '-screen', '0', '1920x1080x24', '-nolisten', 'tcp'],
    { env, stdout: 'pipe', stderr: 'ignore' },
  )
  const { value } = await child.stdout.getReader().read()
  await probe(new TextDecoder().decode(value).trim(), 'term')
  child.kill('SIGTERM')
  await child.exited
}

const modes: Record<string, Kind[]> = {
  kill: ['kill'],
  'kill+term': ['kill', 'term'],
  'kill+sway': ['kill', 'kill', 'sway'],
  'kill+net': ['kill', 'kill', 'kill', 'net'],
}
let lost = 0
for (const [mode, kinds] of Object.entries(modes)) {
  if (
    process.env['STRESS_MODES'] !== undefined &&
    !process.env['STRESS_MODES'].split(',').includes(mode)
  )
    continue
  const tally = new Map<string, number>()
  const end = Date.now() + seconds * 1000
  await Promise.all(
    Array.from({ length: lanes }, async (_, lane) => {
      for (let i = lane; Date.now() < end; i++)
        await one(kinds[i % kinds.length]!, tally).catch((error: unknown) =>
          tally.set(`error ${String(error)}`, (tally.get(`error ${String(error)}`) ?? 0) + 1),
        )
    }),
  )
  console.log(`== ${mode}: ${JSON.stringify(Object.fromEntries([...tally].sort()), null, 1)}`)
  for (const [key, n] of tally) if (key.includes('LOST')) lost += n
}
console.log(`lost: ${lost}`)
process.exit(lost === 0 ? 0 : 1)
