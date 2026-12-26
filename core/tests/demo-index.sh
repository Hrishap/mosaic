#!/usr/bin/env bash
# Index, search, change, exclude and delete on a throwaway folder; fails on any
# wrong output, or if excluded or deleted words stay in the database.
# Uses its own temp HOME, so the real index, grants and files are never touched.
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build --quiet -p mosaic-cli
mosaic=$(realpath "${CARGO_TARGET_DIR:-target}/debug/mosaic")

# `index delete` asks only at a terminal, one made by `script`. Input typed
# before the question is thrown away, so type "yes" once it shows.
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

# Fails unless `mosaic "${@:2}"` exits 0 and prints exactly the lines of $1.
expect() {
  local want=$1 got
  shift
  got=$("$mosaic" "$@" 2>&1) || { echo "$got"; return 1; }
  printf '%s\n' "$got"
  diff <(printf '%s\n' "$want") <(printf '%s\n' "$got")
}

# Whether any database file holds $1.
stored() { grep -rqaiF -- "$1" "$HOME/.local/share/mosaic"; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/home"
docs="$HOME/Documents"
mkdir -p "$docs/private" "$HOME/.config/mosaic"
printf 'March rent receipt\nPaid in cash\n' > "$docs/rent.txt"
printf 'Shopping: milk and bread\n' > "$docs/list.txt"
printf 'rent receipt for the zqxvault account\n' > "$docs/private/secret.txt"
printf 'TOKEN=rent receipt wvjkenv\n' > "$docs/.env"
printf "[grants]\nread = ['%s']\n" "$docs" > "$HOME/.config/mosaic/grants.toml"

echo '== add'
expect "$docs: up to date, 3 file(s), 0 skipped
Undo with: mosaic index remove '$docs'" index add "$docs"

echo '== search'
expect "$docs/private/secret.txt:1: rent receipt for the zqxvault account
$docs/rent.txt:1: March rent receipt" search rent receipt
stored zqxvault
! stored wvjkenv || { echo 'demo FAILED: .env was indexed' >&2; exit 1; }

echo '== change a file, then search'
printf 'April rent receipt\n' > "$docs/list.txt"
expect "$docs/list.txt:1: April rent receipt" search april
expect 'no matches' search shopping
! stored shopping || { echo 'demo FAILED: replaced text is still stored' >&2; exit 1; }

echo '== exclude, then search'
expect "excluded: $docs/private
Undo with: mosaic index include '$docs/private'" index exclude "$docs/private"
! stored zqxvault || { echo 'demo FAILED: excluded text is still stored' >&2; exit 1; }
expect 'no matches' search zqxvault
expect "$docs/list.txt:1: April rent receipt
$docs/rent.txt:1: March rent receipt" search rent receipt
! stored zqxvault || { echo 'demo FAILED: excluded text came back' >&2; exit 1; }

echo '== delete (the script types "yes")'
approve index delete | tee "$tmp/delete"
grep -qx 'The index was deleted.' "$tmp/delete"
! stored April || { echo 'demo FAILED: deleted text is still stored' >&2; exit 1; }
expect 'no folder is indexed' search rent receipt

echo 'demo OK: index and search'
