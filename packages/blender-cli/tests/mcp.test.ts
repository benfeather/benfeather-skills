import { createServer, type Server } from 'node:net'

import { afterEach, describe, expect, it } from 'vitest'

import { execute, probe } from '../src/mcp.ts'
import { freePort, replyOn } from './fake.ts'

const servers: Server[] = []

afterEach(() => {
  for (const server of servers.splice(0)) server.close()
})

/**
 * What `probe` finds on a port whose server answers each request with `reply`.
 * @param reply - The server's answer.
 * @returns What probe finds.
 */
async function probed(reply: string) {
  const port = await freePort()
  servers.push(await replyOn(port, reply))
  return probe(port)
}

const ok = (result: unknown) => `${JSON.stringify({ status: 'ok', result })}\0`

describe("the MCP add-on's answers", () => {
  it('reads a Blender session, and nothing where nothing listens', async () => {
    const session = { pid: 7, file: '/a.blend', objects: 3, version: '5.1.1' }
    expect(await probed(ok(session))).toEqual({ kind: 'session', session })
    expect(await probe(await freePort())).toEqual({ kind: 'none' })
  })

  it.each([
    ['a pid that is not an integer', ok({ pid: '7', file: '', objects: 3, version: '5.1.1' })],
    ['a missing version', ok({ pid: 7, file: '', objects: 3 })],
    ['a result that is not an object', ok([7])],
  ])('takes a session answer with %s as something else', async (_, reply) => {
    expect(await probed(reply)).toEqual({
      kind: 'other',
      reason: 'an answer not shaped as a Blender session',
    })
  })

  it("takes an error answer, JSON that isn't the add-on's, and bytes that aren't JSON as other", async () => {
    expect(await probed(`${JSON.stringify({ status: 'error', message: 'busy' })}\0`)).toEqual({
      kind: 'other',
      reason: 'an error answer: busy',
    })
    for (const reply of ['[1]\0', 'null\0', 'HTTP/1.1 400\r\n\r\n'])
      // oxlint-disable-next-line eslint/no-await-in-loop -- one reply at a time on the one stand-in server
      expect(await probed(reply)).toMatchObject({ kind: 'other' })
  })

  it('gives up on a port that never answers', async () => {
    const port = await freePort()
    const silent = createServer()
    servers.push(silent)
    await new Promise<void>((done) => {
      silent.listen(port, '127.0.0.1', done)
    })
    expect(await execute(port, 'x', 200)).toEqual({
      kind: 'other',
      reason: 'no answer within 0.2 s',
    })
  })

  it('takes a connection the port resets as other, with the reason', async () => {
    const port = await freePort()
    // Once the request is in: a reset before it would fail the client's write (EPIPE), or its read,
    // whichever came first.
    const resetting = createServer((socket) => {
      socket.once('data', () => {
        socket.resetAndDestroy()
      })
    })
    servers.push(resetting)
    await new Promise<void>((done) => {
      resetting.listen(port, '127.0.0.1', done)
    })
    expect(await execute(port, 'x')).toEqual({
      kind: 'other',
      reason: expect.stringMatching(/ECONNRESET/u),
    })
  })
})
