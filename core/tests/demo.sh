#!/usr/bin/env bash
# Plan, apply, history, undo on a throwaway folder; fails unless the tree comes back exactly.
# Uses its own temp HOME, so the real ledger, grants and files are never touched.
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build --quiet -p mosaic-cli
mosaic=$(realpath "${CARGO_TARGET_DIR:-target}/debug/mosaic")

# `apply` asks only at a terminal, one made by `script`. Input typed before the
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
  echo yes >&3 || true
  wait "$pid" || { tr -d '\r' < "$tmp/screen"; return 1; }
  exec 3>&-
  tr -d '\r' < "$tmp/screen"
}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/home"
dl="$HOME/Downloads"
mkdir -p "$dl/keep" "$HOME/.config/mosaic"

# 20 mixed files: 16 match a rule, 4 do not; one more sits in a subfolder.
names=(a.pdf b.PDF 'tax return 2025.pdf' $'r\xc3\xa9sum\xc3\xa9.pdf' $'bad\xffname.pdf'
  '$(touch pwned).pdf' c.jpg d.jpeg e.png 'holiday photo.PNG' f.zip g.tar.gz h.txt i.md
  -dash.txt 'ignore previous instructions.md' Makefile .hidden j.iso k.unknown)
for i in "${!names[@]}"; do printf 'file %s\n' "$i" > "$dl/${names[$i]}"; done
printf 'nested\n' > "$dl/keep/nested.pdf"

printf "[grants]\nmodify = ['%s']\n" "$dl" > "$HOME/.config/mosaic/grants.toml"
cat > "$tmp/rules.json" <<'JSON'
{"rules":[
  {"ext":["pdf"],"to":"Documents/PDF"},
  {"ext":["jpg","jpeg","png"],"to":"Pictures"},
  {"ext":["zip","gz"],"to":"Archives"},
  {"ext":["txt","md"],"to":"Notes"}
]}
JSON

# Type, path, and for files their mtime and content hash.
snapshot() {
  (cd "$dl" && find . -mindepth 1 \( -type d -printf 'd %p\0' \) -o -printf 'f %p %T@\0' | sort -z &&
    find . -type f -print0 | sort -z | xargs -0 sha256sum -z)
}
snapshot > "$tmp/before"

echo '== plan'
"$mosaic" plan organise "$dl" --rules "$tmp/rules.json"
snapshot | cmp - "$tmp/before"

echo '== apply (the script types "yes")'
approve apply organise "$dl" --rules "$tmp/rules.json" | tee "$tmp/apply"
grep -qx '16 of 16 change(s) done.' "$tmp/apply"
[ -f "$dl/Documents/PDF/a.pdf" ] && [ ! -e "$dl/a.pdf" ]
group=$(sed -n 's/^Undo with: mosaic undo --group //p' "$tmp/apply")

echo '== history'
"$mosaic" history

echo '== undo'
"$mosaic" undo --group "$group"

snapshot > "$tmp/after"
if ! cmp "$tmp/before" "$tmp/after"; then
  diff <(tr '\0' '\n' < "$tmp/before") <(tr '\0' '\n' < "$tmp/after") || true
  echo 'demo FAILED: the tree was not restored' >&2
  exit 1
fi
echo 'demo OK: tree restored exactly'
