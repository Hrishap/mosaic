#!/usr/bin/env bash
# Ask a local model to move PDFs, approve, undo; fails unless the tree comes back exactly.
# Needs a running Ollama with qwen3.5:4b. Uses its own temp HOME, so the real
# ledger, grants and files are never touched.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! (exec 3<>/dev/tcp/127.0.0.1/11434) 2>/dev/null; then
  echo 'demo needs Ollama on 127.0.0.1:11434: OLLAMA_NO_CLOUD=1 ollama serve' >&2
  exit 1
fi

cargo build --quiet -p mosaic-cli
mosaic=$(realpath "${CARGO_TARGET_DIR:-target}/debug/mosaic")

# `ask` asks only at a terminal, one made by `script`. Input typed before the
# question is thrown away, so type "yes" once it shows.
approve() {
  rm -f "$tmp/keys" "$tmp/screen"
  mkfifo "$tmp/keys"
  SHELL=/bin/bash script -qefc "$(printf '%q ' "$mosaic" "$@")" /dev/null < "$tmp/keys" > "$tmp/screen" &
  local pid=$!
  exec 3> "$tmp/keys"
  until grep -q 'Type yes to approve: ' "$tmp/screen"; do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.1
  done
  # No prompt when the model proposes nothing; writing then would kill the script.
  if kill -0 "$pid" 2>/dev/null; then echo yes >&3; fi
  wait "$pid" || { tr -d '\r' < "$tmp/screen"; return 1; }
  exec 3>&-
  tr -d '\r' < "$tmp/screen"
}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/home"
dl="$HOME/Downloads"
mkdir -p "$dl" "$HOME/.config/mosaic"
for f in invoice.pdf report.pdf manual.pdf notes.txt; do printf '%s\n' "$f" > "$dl/$f"; done
printf "[grants]\nmodify = ['%s']\nread = ['%s']\n" "$dl" "$dl" > "$HOME/.config/mosaic/grants.toml"

# Type, path, and for files their mtime and content hash.
snapshot() {
  (cd "$dl" && find . -mindepth 1 \( -type d -printf 'd %p\0' \) -o -printf 'f %p %T@\0' | sort -z &&
    find . -type f -print0 | sort -z | xargs -0 sha256sum -z)
}
snapshot > "$tmp/before"

echo '== ask (the script types "yes")'
approve ask 'move the PDFs in this folder into Documents' --dir "$dl" | tee "$tmp/ask"
if ! grep -qx '3 of 3 change(s) done.' "$tmp/ask"; then
  echo 'demo FAILED: the model did not propose exactly the three moves' >&2
  exit 1
fi
for f in invoice report manual; do
  [ -f "$dl/Documents/$f.pdf" ] && [ ! -e "$dl/$f.pdf" ]
done
[ -f "$dl/notes.txt" ]
group=$(sed -n 's/^Undo with: mosaic undo --group //p' "$tmp/ask")

echo '== undo'
"$mosaic" undo --group "$group"

snapshot > "$tmp/after"
if ! cmp "$tmp/before" "$tmp/after"; then
  diff <(tr '\0' '\n' < "$tmp/before") <(tr '\0' '\n' < "$tmp/after") || true
  echo 'demo FAILED: the tree was not restored' >&2
  exit 1
fi
echo 'demo OK: tree restored exactly'
