#!/usr/bin/env bash
# Probe for #29: runs no-prose's launcher from a scratch repo outside benfeather-skills.
L=$1
r=$(mktemp -d); cd "$r" && git init -q
echo "--- help, fresh bun cache (fetched from npm)"
BUN_INSTALL_CACHE_DIR="$r/cache" "$L" --help >"$r/out" 2>&1; echo "exit=$?"; head -1 "$r/out"
echo "--- run with no credential"
env -u ANTHROPIC_API_KEY -u CLAUDE_CODE_OAUTH_TOKEN "$L" run --fixture "$r/none" --condition none --harness claude --runs "$r/runs" >"$r/out" 2>&1; echo "exit=$?"; tail -3 "$r/out"
echo "--- registry unreachable, empty cache"
BUN_CONFIG_REGISTRY=http://127.0.0.1:9 BUN_INSTALL_CACHE_DIR="$r/cache2" "$L" --help >"$r/out" 2>&1; echo "exit=$?"; head -1 "$r/out"
cd /; rm -rf "$r"
