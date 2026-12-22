// The waits of godot-cli that a file ends, each with what it watches and what ends it.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import {
  newOwner,
  ownEnv,
  processIdentity,
  releaseLock,
  takeLock,
} from '@benfeather-skills/engine-runtime'

import { claim } from '../../src/core/claim.ts'
import { registryFolder } from '../../src/core/editors.ts'
import type { Context } from '../../src/core/operations.ts'
import { waitForClassCache } from '../../src/editor/refresh.ts'
import { awaitRegistration } from '../../src/editor/wait.ts'

/** A wait under way: the folder it watches, what ends it, and the wait. */
export type Waiting = Readonly<{ folder: string; end: () => void; done: Promise<unknown> }>

const hourMs = 3_600_000

/**
 * A run that waits for the checkout lease `verify` holds.
 * @param ctx - The run's context.
 * @returns The wait.
 */
function leaseWait(ctx: Context): Waiting {
  const directory = join(ctx.ws.state, 'locks', 'workspace')
  const holder = newOwner('verify')
  mkdirSync(dirname(directory), { recursive: true })
  takeLock(directory, holder)
  return {
    folder: dirname(directory),
    end: () => {
      releaseLock(directory, holder.token)
    },
    done: claim(directory, 'format', undefined, hourMs),
  }
}

/**
 * An editor start that waits for its editor, this process standing in for it, to register.
 * @param ctx - The start's context.
 * @returns The wait.
 */
function registrationWait(ctx: Context): Waiting {
  const folder = registryFolder()
  mkdirSync(folder, { recursive: true })
  const { pid } = process
  const { root } = ctx.ws
  const launcher = {
    name: 'editor',
    pid,
    identity: processIdentity(pid),
    command: [],
    log: 'editor.log',
    state: 'running',
  }
  const key = process.platform === 'darwin' ? root.toLowerCase() : root
  return {
    folder,
    end: () => {
      writeFileSync(join(folder, 'editor.json'), JSON.stringify({ _key: key, pid, port: 6550 }))
    },
    done: awaitRegistration(ctx, [], launcher, Date.now() + hourMs),
  }
}

/**
 * An editor refresh that waits for the class cache to list LootNumbers, which game/a.gd declares.
 * @param ctx - The refresh's context.
 * @returns The wait.
 */
function classCacheWait(ctx: Context): Waiting {
  const folder = join(ctx.ws.root, '.godot')
  mkdirSync(folder, { recursive: true })
  return {
    folder,
    end: () => {
      writeFileSync(
        join(folder, 'global_script_class_cache.cfg'),
        'list=[{ "class": &"LootNumbers", "path": "res://game/a.gd" }]\n',
      )
    },
    done: waitForClassCache(ctx, hourMs, 'Refresh again.'),
  }
}

/** Each wait, for a checkout whose game/a.gd declares the class LootNumbers. */
export const waits: readonly (readonly [string, (ctx: Context) => Waiting])[] = [
  ['a run that waits for the checkout lease', leaseWait],
  ['an editor start that waits for its editor to register', registrationWait],
  ['an editor refresh that waits for the class cache', classCacheWait],
]

/**
 * The context of a run in `ws`.
 * @param ws - The checkout.
 * @returns The context.
 */
export const contextOf = (ws: Context['ws']): Context => ({
  ws,
  env: ownEnv(),
  signal: new AbortController().signal,
})
