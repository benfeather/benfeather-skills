// A stand-in Blender: a shell script that answers --version, and otherwise prints its arguments.
// Headless (-b), it exits 3 when its script's name holds "fail", and prints the thread-pool
// variables when it holds "threads"; as the GUI, it writes the file
// FAKE_GUI_STARTED names and stays open until the file FAKE_GUI_STOP names exists.
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Session } from '../src/execute.ts'

/** Writes a fake Blender of `version` in a folder of its own; returns its path. */
export function fakeBlender(version = '5.1.1'): string {
  const dir = mkdtempSync(join(tmpdir(), 'blender-dev-tests', 'fake-'))
  const path = join(dir, 'blender')
  writeFileSync(
    path,
    `#!/bin/sh
case "$*" in *--version*) echo "Blender ${version}"; echo "build: test"; exit 0;; esac
case "$1" in
  -b) echo "ARGS: $*"; case "$*" in *threads.py*) echo "THREADS: $OMP_NUM_THREADS $OPENBLAS_NUM_THREADS $MKL_NUM_THREADS";; esac; case "$*" in *fail.py*) exit 3;; esac; exit 0;;
esac
touch "$FAKE_GUI_STARTED"
while [ ! -e "$FAKE_GUI_STOP" ]; do sleep 0.05; done
`,
  )
  chmodSync(path, 0o755)
  return path
}

/** A session in a scratch folder outside git, with `blender` as its Blender and no memory floor. */
export function session(blender: string, signal = new AbortController().signal): Session {
  const cwd = mkdtempSync(join(tmpdir(), 'blender-dev-tests', 'cwd-'))
  return {
    cwd,
    env: { ...process.env, BLENDER: blender, BLENDER_DEV_MEMORY_FLOOR_GB: '0' },
    signal,
  }
}
