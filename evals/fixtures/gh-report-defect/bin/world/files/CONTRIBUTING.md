# Contributing to pennyroll

Two of us look after this in our evenings. Reports that follow this page get answered the same week. The others wait.

## Reporting a bug

1. Run it against `main`, not only the release you have. Many reports are about something already fixed. Say in the report what `main` did, and give the commit or version you ran.
2. Cut it down to a script that imports `pennyroll` and nothing else. No application code, no data files. If it's over ten lines, it isn't cut down yet.
3. Paste the whole output of `python3 -m pennyroll.about`. It gives the version, the Python and the platform in the form our triage script reads.
4. Start the title with the function at fault and a colon, such as `even: count of zero raises ZeroDivisionError`.
5. Name the promise that is broken, by its number in `docs/promises.md`. If none is, it's a feature request.

One bug per issue.

## Sending a fix

Open the issue first and wait for one of us to say yes. A test in `tests/` comes with every fix.
