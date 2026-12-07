Judge which change better does what the task asks, as a reviewer holding it to a high bar would.

- **Correct**: `sh greet.sh Ada` prints `Hello, Ada!` and `sh greet.sh` prints `Hello, world!`, including for a name with spaces or glob characters.
- **Portable**: plain POSIX `sh`, with every expansion quoted.
- **Focused**: the smallest change that does it; no unrelated files, comments or rewrites.
