// A stand-in Blender: a shell script that answers --version, and otherwise prints its arguments.
// Headless (-b), it exits 3 when its script's name holds "fail", runs until stopped when it holds "slow"
// and 0.6 s, past a memory measure, when it holds "steady", and prints the thread-pool variables
// when it holds "threads"; as the GUI, it runs fakeAddon, which acts as FAKE_GUI_MODE says.
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { ownEnv, processIdentity } from '@benfeather-skills/engine-runtime'

import type { Session } from '../src/execute.ts'
import type { OwnedGui } from '../src/gui-owned.ts'

export { until, waitLimitMs } from '@benfeather-skills/vitest-setup/waits'

// fakeAddon: a stand-in for GUI Blender with the MCP add-on, which the fake Blender runs as the GUI: FILE?
// --python gui_start.py -- PORT STATUS. FAKE_GUI_MODE picks what it does: `listen` answers the
// add-on's protocol on PORT (a request whose code makes a mesh adds an object), `missing` reports
// the add-on missing, `exit` fails to open a display, `hang` never runs its startup script, and
// `deaf` says it listens but doesn't. FAKE_GUI_DELAY_MS delays `listen`. As the session answers,
// `display` is the DISPLAY and WAYLAND_DISPLAY it was given: `:99|`.
const fakeAddon = `import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'

const args = process.argv.slice(2)
const [port = '0', status = ''] = args.slice(args.indexOf('--') + 1)
const file = args.find((arg) => arg.endsWith('.blend')) ?? ''
const answer = (state: object) => {
  // Whole or not there, as gui_start.py writes it
  writeFileSync(\`\${status}.tmp\`, JSON.stringify({ version: 1, pid: process.pid, ...state }))
  renameSync(\`\${status}.tmp\`, status)
}
let objects = 3

const mode = process.env['FAKE_GUI_MODE']
// The memory claim of the admission it runs inside, once passed to this process: its size, and
// whether this process holds it.
const claimed = async () => {
  const pools = process.env['ENGINE_RUNTIME_STATE_DIR'] ?? ''
  const token = process.env['ENGINE_RUNTIME_ADMISSION'] ?? ''
  for (let tries = 0; tries < 100; tries++) {
    try {
      const { memory } = JSON.parse(readFileSync(\`\${pools}/admissions/\${token}.json\`, 'utf8'))
      const claim = JSON.parse(readFileSync(\`\${pools}/memory/holders/\${memory}.json\`, 'utf8'))
      if (claim.pid === process.pid) return \`\${claim.slots} held by Blender\`
    } catch {}
    await Bun.sleep(20)
  }
  return 'none'
}
if (mode === 'exit') {
  console.error('memory claim: ' + (await claimed()))
  console.error('Unable to open a display')
  process.exit(1)
}
if (mode === 'missing') answer({ state: 'failed', error: 'ADDON_MISSING', message: 'no add-on' })
if (mode === 'broken') answer({ state: 'failed' })
if (mode === 'hang') console.log('hanging')
if (mode === 'deaf') answer({ state: 'listening', port: Number(port) })
if (mode === 'listen') await Bun.sleep(Number(process.env['FAKE_GUI_DELAY_MS'] ?? '0'))
if (mode === 'listen') {
  createServer((socket) => {
    socket.on('data', (data) => {
      const request = JSON.parse(data.toString('utf8').split('\\0')[0] ?? '{}') as { code: string }
      if (request.code.includes('meshes.new')) objects += 1
      const display = \`\${process.env['DISPLAY'] ?? ''}|\${process.env['WAYLAND_DISPLAY'] ?? 'unset'}\`
      const result = { pid: process.pid, file, objects, version: '5.1.1', found: objects > 3, display }
      socket.end(\`\${JSON.stringify({ status: 'ok', result })}\\0\`)
    })
  }).listen(Number(port), '127.0.0.1', () => {
    answer({ state: 'listening', port: Number(port) })
  })
}
// Stay open, as Blender does, until stopped.
setInterval(() => {
  process.title = 'fake-blender'
}, 1000)
`

/**
 * Writes a fake Blender of `version` in a folder of its own; returns its path.
 * @param version - The version it prints.
 * @returns The fake's path.
 */
export function fakeBlender(version = '5.1.1'): string {
  const dir = mkdtempSync(join(tmpdir(), 'blender-cli-tests', 'fake-'))
  const path = join(dir, 'blender')
  writeFileSync(
    path,
    `#!/bin/sh
case "$*" in *--version*) echo "Blender ${version}"; echo "build: test"; exit 0;; esac
case "$1" in
  -b) echo "ARGS: $*"; case "$*" in *threads.py*) echo "THREADS: $OMP_NUM_THREADS $OPENBLAS_NUM_THREADS $MKL_NUM_THREADS";; esac; case "$*" in *fail.py*) exit 3;; *old.py*) echo "blender-cli: too old: 4.5.3"; exit 1;; *slow.py*) exec sleep 600;; *steady.py*) sleep 0.6;; esac; case "$*" in *memory.py*) claim=$(grep -o '"memory": *"[^"]*"' "$ENGINE_RUNTIME_STATE_DIR/admissions/$ENGINE_RUNTIME_ADMISSION.json" | cut -d'"' -f4); grep -ho '"slots": [0-9]*' "$ENGINE_RUNTIME_STATE_DIR/memory/holders/$claim.json";; esac; exit 0;;
esac
exec ${process.execPath} ${join(dir, 'addon.ts')} "$@"
`,
  )
  writeFileSync(join(dir, 'addon.ts'), fakeAddon)
  chmodSync(path, 0o755)
  // A stand-in Xvfb beside it: names display 99 on -displayfd 1, as Xvfb does, and stays up until
  // stopped; with FAKE_XVFB=fail it exits first, naming none, and with FAKE_XVFB=hang it names
  // none and stays up; with FAKE_XVFB=slow it names its display a second late.
  const xvfb = join(dir, 'Xvfb')
  writeFileSync(
    xvfb,
    '#!/bin/sh\n[ "$FAKE_XVFB" = fail ] && { echo "Fatal server error" >&2; exit 1; }\n[ "$FAKE_XVFB" = hang ] && exec sleep 300\n[ "$FAKE_XVFB" = slow ] && sleep 1\necho 99\nexec sleep 300\n',
  )
  chmodSync(xvfb, 0o755)
  return path
}

/** The scripts a session's folder holds, empty: the fake Blender goes by their names. */
const scripts = [
  'fail.py',
  'job.py',
  'make.py',
  'memory.py',
  'old.py',
  'r.py',
  'slow.py',
  'steady.py',
  'threads.py',
]

/**
 * A session in a scratch folder outside git, with `blender` as its Blender, the folder it is in
 * first on PATH (for the stand-in Xvfb beside a fake Blender) and no memory floor.
 * @param blender - The Blender the session runs.
 * @param signal - The signal that cancels its runs.
 * @returns The session.
 */
export function session(blender: string, signal = new AbortController().signal): Session {
  const cwd = mkdtempSync(join(tmpdir(), 'blender-cli-tests', 'cwd-'))
  for (const script of scripts) writeFileSync(join(cwd, script), '')
  const path = `${dirname(blender)}:${ownEnv()['PATH'] ?? ''}`
  return {
    cwd,
    env: { ...ownEnv(), PATH: path, BLENDER: blender, BLENDER_CLI_MEMORY_FLOOR_GB: '0' },
    signal,
  }
}

/**
 * A port nothing listens on.
 * @returns The port.
 */
export async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((done) => {
    server.listen(0, '127.0.0.1', done)
  })
  const address = server.address()
  await new Promise<void>((done) => {
    server.close(() => {
      done()
    })
  })
  return typeof address === 'object' && address !== null ? address.port : 0
}

/**
 * A server on `port` that answers each connection with `reply`, until closed.
 * @param port - The port to listen on.
 * @param reply - What each connection is answered with.
 * @returns The server, to close.
 */
export async function replyOn(port: number, reply: string): Promise<Server> {
  const server = createServer((socket) => {
    socket.on('data', () => {
      socket.end(reply)
    })
  })
  await new Promise<void>((done) => {
    server.listen(port, '127.0.0.1', done)
  })
  return server
}

/**
 * A session whose fake GUI Blender acts as `mode` says, claiming 1 GB.
 * @param mode - How the fake GUI Blender acts: listen, hang, exit and the rest.
 * @param extra - More of the session's environment.
 * @returns The session.
 */
export function guiSession(
  mode: string,
  extra: Readonly<Record<string, string | undefined>> = {},
): Session {
  const base = session(fakeBlender())
  return {
    ...base,
    env: { ...base.env, FAKE_GUI_MODE: mode, BLENDER_CLI_GUI_MEMORY_GB: '1', ...extra },
  }
}

/**
 * A scratch folder for one test's files.
 * @returns The folder's path.
 */
export const scratch = (): string => mkdtempSync(join(tmpdir(), 'blender-cli-tests', 'scratch-'))

/**
 * An environment with the stand-in Xvfb beside `blender` first on PATH.
 * @param blender - The fake Blender, beside which the stand-in Xvfb is.
 * @param extra - More of the environment.
 * @returns The environment.
 */
export const withFakes = (
  blender: string,
  extra: Readonly<Record<string, string>> = {},
): Record<string, string | undefined> => ({
  ...ownEnv(),
  PATH: `${dirname(blender)}:${ownEnv()['PATH'] ?? ''}`,
  ...extra,
})

/**
 * A record on `port` of a start whose supervisor is `supervisor`, Blender not yet known, called
 * by this process; `more` sets the rest.
 * @param port - The add-on's port.
 * @param supervisor - The supervisor's pid.
 * @param more - The record's other fields.
 * @returns The record.
 */
export function ownedRecord(
  port: number,
  supervisor: number,
  more: Partial<OwnedGui> = {},
): OwnedGui {
  return {
    version: 1,
    port,
    supervisor,
    supervisorIdentity: processIdentity(supervisor),
    pid: null,
    identity: null,
    unit: null,
    caller: process.pid,
    callerIdentity: processIdentity(process.pid),
    checkout: '/',
    file: null,
    request: '/nonexistent/request.json',
    log: '/dev/null',
    startedAt: new Date().toISOString(),
    ...more,
  }
}

/** What a person's own Blender session answers. */
export const userSession = `${JSON.stringify({ status: 'ok', result: { pid: 1, file: '', objects: 3, version: '5.1.1' } })}\0`
