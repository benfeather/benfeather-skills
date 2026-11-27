// A fake gh for merge's tests: the pull requests it opens live in a JSON file, and merging one
// makes the merge commit in the test's bare origin, as GitHub would. Nothing reaches GitHub.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const script = `#!${process.execPath}
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.env.FAKE_GH_DIR
const args = process.argv.slice(2)
appendFileSync(join(dir, 'calls.jsonl'), JSON.stringify(args) + '\\n')
const file = join(dir, 'prs.json')
const prs = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []
const save = () => writeFileSync(file, JSON.stringify(prs, null, 2))
const flag = (name) => args[args.indexOf(name) + 1]
const flags = (name) => args.flatMap((a, i) => (a === name ? [args[i + 1]] : []))
const pr = prs.find((p) => String(p.number) === args[2])
const git = (cwd, ...rest) => {
  const proc = Bun.spawnSync(['git', '-c', 'user.name=gh', '-c', 'user.email=gh@example.com', ...rest], { cwd, stdout: 'pipe', stderr: 'pipe' })
  if (proc.exitCode !== 0) { console.error(proc.stderr.toString()); process.exit(1) }
  return proc.stdout.toString().trim()
}
const view = (p) => ({ number: p.number, url: p.url, state: p.state, labels: p.labels.map((name) => ({ name })), reviewDecision: p.reviewDecision, author: { login: p.author }, latestReviews: p.latestReviews })
// FAKE_GH_CLOSED lists the issues closed before the test, by number; closed.json, those it closes.
const closedFile = join(dir, 'closed.json')
const closed = existsSync(closedFile) ? JSON.parse(readFileSync(closedFile, 'utf8')) : []
const isClosed = (n) => (process.env.FAKE_GH_CLOSED ?? '').split(',').includes(n) || closed.some((c) => c.number === Number(n))
if (args[0] === 'repo' && args[1] === 'view') {
  // No FAKE_GH_DEFAULT: a repository whose default branch gh reports as no ref at all.
  const name = process.env.FAKE_GH_DEFAULT
  console.log(JSON.stringify({ defaultBranchRef: name === undefined ? null : { name } }))
  process.exit(0)
}
if (args[0] === 'issue' && args[1] === 'view') {
  // FAKE_GH_ENVIRONMENT lists the issues labelled environment, by number.
  const environment = (process.env.FAKE_GH_ENVIRONMENT ?? '').split(',').includes(args[2])
  console.log(JSON.stringify({ labels: environment ? [{ name: 'environment' }] : [], state: isClosed(args[2]) ? 'CLOSED' : 'OPEN' }))
  process.exit(0)
}
if (args[0] === 'issue' && args[1] === 'close') {
  // FAKE_GH_CLOSE_FAILS fails the close of the issue it names, or of every issue as 'all', as an
  // outage or a lost permission would.
  const fails = process.env.FAKE_GH_CLOSE_FAILS
  if (fails === 'all' || fails === args[2]) { console.error('fake gh: close failed'); process.exit(1) }
  closed.push({ number: Number(args[2]), comment: flag('--comment') })
  writeFileSync(closedFile, JSON.stringify(closed))
  process.exit(0)
}
if (args[0] !== 'pr') { console.error('fake gh: no ' + args.join(' ')); process.exit(1) }
switch (args[1]) {
  case 'list':
    // Newest first, as gh lists them; --state all lists every state, else the one named.
    console.log(JSON.stringify(prs.filter((p) => (flag('--state') === 'all' || p.state === flag('--state').toUpperCase()) && p.head === flag('--head') && p.base === flag('--base')).toReversed().map(view)))
    break
  case 'create': {
    const number = prs.length + 1
    const url = 'https://github.com/fake/repo/pull/' + number
    prs.push({ number, url, state: 'OPEN', head: flag('--head'), base: flag('--base'), title: flag('--title'), body: flag('--body'), labels: flags('--label'), author: 'agent', reviewDecision: '', latestReviews: [] })
    save()
    console.log(url)
    break
  }
  case 'edit':
    if (args.includes('--title')) pr.title = flag('--title')
    if (args.includes('--body')) pr.body = flag('--body')
    save()
    break
  case 'merge': {
    const clone = mkdtempSync(join(dir, 'clone-'))
    git(dir, 'clone', '-q', process.env.FAKE_GH_ORIGIN, clone)
    if (git(clone, 'rev-parse', 'origin/' + pr.head) !== flag('--match-head-commit')) { console.error('head moved'); process.exit(1) }
    git(clone, 'merge', '--no-ff', '-q', '-m', 'Merge pull request #' + pr.number + ' from ' + pr.head, 'origin/' + pr.head)
    git(clone, 'push', '-q', 'origin', 'HEAD:' + pr.base)
    rmSync(clone, { recursive: true, force: true })
    pr.state = 'MERGED'
    save()
    break
  }
  default:
    console.error('fake gh: no ' + args.join(' '))
    process.exit(1)
}
`

/** A pull request as the fake keeps it. */
export interface FakePr {
  readonly number: number
  readonly url: string
  readonly state: 'OPEN' | 'CLOSED' | 'MERGED'
  readonly head: string
  readonly base: string
  readonly title: string
  readonly body: string
  readonly labels: readonly string[]
  /** Gh's reviewDecision: empty on a repository without branch protection, as this one. */
  readonly reviewDecision: string
  /** The login that opened it: the session's account. */
  readonly author: string
  /** Each reviewer's latest review. */
  readonly latestReviews: readonly {
    readonly author: { readonly login: string }
    readonly state: string
  }[]
}

export interface FakeGh {
  /** The environment that puts the fake first on PATH, merging into origin. */
  readonly env: Readonly<Record<string, string>>
  /** Every gh command line run, in order. */
  readonly calls: () => string[][]
  readonly prs: () => FakePr[]
  /** The issues gh issue close closed, in order, with the comment it left. */
  readonly closed: () => { readonly number: number; readonly comment: string }[]
  /** Changes a pull request as a person on GitHub would: a review, a label removed. */
  readonly edit: (number: number, change: Partial<FakePr>) => void
}

/**
 * Installs a fake gh in dir/gh, whose merges land in the bare repository origin, and whose
 * repository's default branch is defaultBranch.
 */
export function fakeGh(dir: string, origin: string, defaultBranch: string): FakeGh {
  const home = join(dir, 'gh')
  mkdirSync(join(home, 'bin'), { recursive: true })
  writeFileSync(join(home, 'bin/gh'), script)
  chmodSync(join(home, 'bin/gh'), 0o755)
  const file = join(home, 'prs.json')
  const prs = (): FakePr[] =>
    existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as FakePr[]) : []
  return {
    env: {
      PATH: `${join(home, 'bin')}:${process.env['PATH'] ?? ''}`,
      FAKE_GH_DIR: home,
      FAKE_GH_ORIGIN: origin,
      FAKE_GH_DEFAULT: defaultBranch,
    },
    calls: () =>
      existsSync(join(home, 'calls.jsonl'))
        ? readFileSync(join(home, 'calls.jsonl'), 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as string[])
        : [],
    prs,
    closed: () =>
      existsSync(join(home, 'closed.json'))
        ? (JSON.parse(readFileSync(join(home, 'closed.json'), 'utf8')) as {
            number: number
            comment: string
          }[])
        : [],
    edit: (number, change) => {
      writeFileSync(
        file,
        JSON.stringify(prs().map((p) => (p.number === number ? { ...p, ...change } : p))),
      )
    },
  }
}
