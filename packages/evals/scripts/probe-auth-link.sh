#!/usr/bin/env bash
# Proves the installed Codex keeps a linked auth.json a link when it saves credentials.
# `codex login --with-api-key` and a ChatGPT token refresh both save through the same
# FileAuthStorage::save, so a login in a throwaway home stands in for a refresh.
# Everything lives in a temp folder; the real ~/.codex is never touched.
set -euo pipefail

root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
mkdir -p "$root/real" "$root/sandbox/.codex"
printf '{"auth_mode":"apikey","OPENAI_API_KEY":"sk-probe-old"}\n' >"$root/real/auth.json"
chmod 600 "$root/real/auth.json"
printf 'cli_auth_credentials_store = "file"\n' >"$root/sandbox/.codex/config.toml"
ln -s "$root/real/auth.json" "$root/sandbox/.codex/auth.json"

printf 'sk-probe-new' | env -i PATH="$PATH" HOME="$root/sandbox" CODEX_HOME="$root/sandbox/.codex" \
  codex login --with-api-key >/dev/null 2>&1

codex --version
if [[ -L "$root/sandbox/.codex/auth.json" ]]; then
  echo "link: kept -> $(readlink "$root/sandbox/.codex/auth.json")"
else
  echo "link: REPLACED by a regular file"
  exit 1
fi
if grep -q 'sk-probe-new' "$root/real/auth.json"; then
  echo "target: holds the new credential"
else
  echo "target: still holds the old credential"
  exit 1
fi
