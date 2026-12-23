/** Prints `<name>:seen` or `<name>:hidden` for each `<name>=<path>` argument, by listing or reading it. */
export const LOOK = `
for each; do
  path=\${each#*=}
  if { [ -d "$path" ] && ls -A "$path" | grep -q .; } || { [ -f "$path" ] && head -c 1 "$path" >/dev/null; }
  then echo "\${each%%=*}:seen"; else echo "\${each%%=*}:hidden"; fi
done`
