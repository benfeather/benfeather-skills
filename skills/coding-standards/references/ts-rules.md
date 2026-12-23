# TypeScript

Strict TypeScript on Bun, where the gate's lint, compiler and coverage settle everything mechanical ([ts-setup.md](ts-setup.md)). These are the calls they pass and a reviewer still rejects, each with the mistake it comes from.

## Types

- A value from outside (JSON, argv, a child's output) is parsed once, where it enters, by a zod schema, and its type is that schema's `z.infer`. _A hand-written shape sat beside the schema of the same result, free to drift from it._

## Errors

- A `catch` names the one failure it expects, by code or shape, and rethrows the rest. _A catch-all read every git failure as "no shared history", and a failed rescan lost its own error._

## Files and processes

- A file another process may read is written whole: to a temporary sibling, then renamed over it. _A reader met half a coverage report, and a half-saved image loaded as NaN._
- Wait for the event (an exit, a marker file, a message), with a timeout far above any load that only ends a hang. _A fixed 0.3 s sleep and a 200 ms deadline both failed on a busy machine._
- Compare paths after `realpath`. _macOS's temp folder is a link, so the path git reported never equalled the one the code built._

## Cost

- An entry point's static imports are paid by every call, `--help` included: a command loads its own module with `await import()`. _Every godot-cli call loaded every command._
- A probe (git, a version, the filesystem) is made once and its answer passed down. _Each layer asked git for the checkout again._

## Tests

- In scope: everything in `src/`, held at 100% coverage. `src/cli.ts` alone is unmeasured, so it only wires: parse argv, call, print, set the exit code. _Help and result formatting grew there untested._
- A branch no test can reach is deleted, since the types already rule it out. _Dead fallbacks, legacy arms and `satisfies never` defaults sat in `src/` until the coverage rule found them._
