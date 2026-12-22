// The processes of a Mac, which has no /proc: libSystem gives each one's command line and folder.
import { dlopen, type Library } from 'bun:ffi'

/** A running process, as the machine's process table gives it. */
export interface ProcessEntry {
  readonly pid: number
  /** Its command line, the program's name first. */
  readonly command: readonly string[]
  /** Reads the folder it works in; throws, or gives none (''), once the process has ended. */
  readonly folder: () => string
  /** Reads its parent's pid; throws, or gives none (0), once the process has ended. */
  readonly parent: () => number
}

/** The libSystem calls that read the process table, each writing to the array it is given. */
const calls = {
  sysctl: { args: ['ptr', 'u32', 'ptr', 'ptr', 'ptr', 'u64'], returns: 'i32' },
  proc_listallpids: { args: ['ptr', 'i32'], returns: 'i32' },
  proc_pidinfo: { args: ['i32', 'i32', 'u64', 'ptr', 'i32'], returns: 'i32' },
} as const

/** A libSystem, through those calls. */
export type LibSystem = {
  readonly [Name in keyof typeof calls]: (
    ...given: Parameters<Library<typeof calls>['symbols'][Name]>
  ) => number
}

/**
 * The libSystem at `library`, or null where it can't be loaded.
 * @param library - Its path.
 * @returns The library, or null.
 */
export function libSystem(library = '/usr/lib/libSystem.B.dylib'): LibSystem | null {
  try {
    return dlopen(library, calls).symbols
  } catch {
    return null
  }
}

let loaded: LibSystem | null | undefined

/**
 * This machine's libSystem, loaded once: a machine without it (null) isn't asked again.
 * @returns The library, or null.
 */
function ownLibrary(): LibSystem | null {
  if (loaded === undefined) loaded = libSystem()
  return loaded
}

/** The sysctl name of a process's arguments: CTL_KERN, KERN_PROCARGS2. */
const processArguments = [1, 49] as const
/** The most bytes a process's arguments and environment take (macOS's ARG_MAX). */
const argumentsLimit = 1024 * 1024
/** PROC_PIDTBSDINFO: a process's facts, its status (SZOMB for a zombie) and parent among them. */
const factsInfo = { flavor: 3, bytes: 136, status: 4, parent: 16, zombie: 5 } as const
/** PROC_PIDVNODEPATHINFO: a process's folder, then its root, each a vnode's facts and its path. */
const folderInfo = { flavor: 9, bytes: 2352, path: 152, pathBytes: 1024 } as const

/**
 * The text of the bytes before the first zero byte.
 * @param bytes - The bytes.
 * @returns The text.
 */
const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes).replace(/\0.*$/su, '')

/**
 * A process's facts, a zombie's too: all zeroes for one that has gone, or without libSystem.
 * @param pid - The process.
 * @param library - The library that reads it.
 * @returns The facts.
 */
function factsOf(pid: number, library: LibSystem | null): DataView {
  const info = new Uint8Array(factsInfo.bytes)
  // The argument 1 asks for zombies too
  library?.proc_pidinfo(pid, factsInfo.flavor, 1n, info, info.byteLength)
  return new DataView(info.buffer)
}

/**
 * The command line in what KERN_PROCARGS2 gives: the argument count, the program's path, zero bytes
 * that pad it, then each argument ended by a zero byte, and the environment after them.
 * @param bytes - What it gives.
 * @returns The arguments, the program's name first.
 */
function commandLineIn(bytes: Uint8Array): string[] {
  const count = new DataView(bytes.buffer, bytes.byteOffset).getInt32(0, true)
  let at = bytes.indexOf(0, 4)
  while (bytes[at] === 0) at += 1
  return new TextDecoder().decode(bytes.subarray(at)).split('\0').slice(0, count)
}

/**
 * Each process of this Mac that this user may read; null where libSystem can't be loaded.
 * @param library - The library that reads them.
 * @returns The processes, or null.
 */
export function macProcesses(library = ownLibrary()): ProcessEntry[] | null {
  if (library === null) return null
  // Room for the processes that start between the count and the list.
  const pids = new Int32Array(library.proc_listallpids(null, 0) + 64)
  const listed = library.proc_listallpids(pids, pids.byteLength)
  const buffer = new Uint8Array(argumentsLimit)
  return [...pids.subarray(0, listed)].flatMap((pid) => {
    const size = new BigUint64Array([BigInt(buffer.byteLength)])
    const name = new Int32Array([...processArguments, pid])
    // Another user's process, or one that has ended, gives none.
    if (library.sysctl(name, name.length, buffer, size, null, 0n) !== 0) return []
    const folder = (): string => {
      const info = new Uint8Array(folderInfo.bytes)
      library.proc_pidinfo(pid, folderInfo.flavor, 0n, info, info.byteLength)
      return textOf(info.subarray(folderInfo.path, folderInfo.path + folderInfo.pathBytes))
    }
    const command = commandLineIn(buffer.subarray(0, Number(size[0])))
    const parent = (): number => factsOf(pid, library).getUint32(factsInfo.parent, true)
    return [{ pid, command, folder, parent }]
  })
}

/**
 * Whether a Mac's process has ended, though the one that started it has yet to read how.
 * @param pid - The process.
 * @param library - The library that reads it.
 * @returns Whether it is a zombie; false where libSystem can't be loaded.
 */
export function macZombie(pid: number, library = ownLibrary()): boolean {
  return factsOf(pid, library).getUint32(factsInfo.status, true) === factsInfo.zombie
}
