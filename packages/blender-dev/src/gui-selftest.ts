// `gui selftest`: proves on this machine that `gui` starts a GUI Blender whose MCP add-on answers,
// reuses it untouched on a second call, and closes only it.

import { ToolError, type Workspace } from 'dev-runtime'

import type { Session } from './execute.ts'
import { stopGui } from './gui-process.ts'
import { launchGui } from './gui.ts'
import { execute, isRecord, probe } from './mcp.ts'

/** The ports the selftest tries, after the add-on's default so it never meets a person's session. */
const selftestPorts = Array.from({ length: 23 }, (_, i) => 9877 + i)

/** The first selftest port nothing listens on. */
async function freePort(): Promise<number> {
  for (const port of selftestPorts) if ((await probe(port, 1000)).kind === 'none') return port
  throw new ToolError('PORT_BUSY', 'Ports 9877 to 9899 are all taken: pass --port with a free one.')
}

const marker = 'blender_dev_selftest'

/** Adds an object named `marker` to the session's scene: the work a reuse must keep. */
const addMarker = [
  'import bpy',
  `mesh = bpy.data.meshes.new("${marker}")`,
  `bpy.context.scene.collection.objects.link(bpy.data.objects.new("${marker}", mesh))`,
  'result = {"objects": len(bpy.data.objects)}',
].join('\n')

const hasMarker = `import bpy\nresult = {"found": "${marker}" in bpy.data.objects}`

/** One check's verdict. */
interface Check {
  readonly name: string
  readonly ok: boolean
  readonly detail: string
}

/**
 * Starts a GUI Blender on `port` (else a free selftest port), checks it is ready and owned, adds an
 * object, calls `gui` again and checks the same session answers with the object kept, then stops it
 * and checks the port is free. Fails SELFTEST_FAILED naming the checks that failed.
 */
export async function guiSelftest(
  session: Readonly<Session>,
  ws: Workspace,
  port: number | undefined,
  timeoutS: number,
): Promise<unknown> {
  const chosen = port ?? (await freePort())
  const checks: Check[] = []
  const check = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail })
  const startedAt = Date.now()
  try {
    const first = await launchGui(session, ws, { port: chosen, timeoutS })
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1)
    check(
      'start',
      !first.reused && first.owned,
      `pid ${first.pid} ready on port ${chosen} in ${seconds} s`,
    )
    const added = await execute(chosen, addMarker)
    check('scene', added.kind === 'mcp', `added ${marker}: ${JSON.stringify(added)}`)
    const second = await launchGui(session, ws, { port: chosen, timeoutS })
    check(
      'reuse',
      second.reused && second.owned && second.pid === first.pid,
      `pid ${second.pid}, reused ${second.reused}`,
    )
    const kept = await execute(chosen, hasMarker)
    check(
      'scene kept',
      kept.kind === 'mcp' && isRecord(kept.result) && kept.result['found'] === true,
      JSON.stringify(kept),
    )
  } catch (error) {
    check('run', false, error instanceof Error ? error.message : String(error))
  } finally {
    await stopGui(session, chosen)
    const after = await probe(chosen, 1000)
    check(
      'stop',
      after.kind === 'none',
      `port ${chosen} ${after.kind === 'none' ? 'free' : 'still answers'}`,
    )
  }
  const lines = checks.map((c) => `${c.ok ? 'PASS' : 'FAIL'} ${c.name}: ${c.detail}`)
  if (checks.some((c) => !c.ok)) throw new ToolError('SELFTEST_FAILED', lines.join('\n'))
  return lines.join('\n')
}
