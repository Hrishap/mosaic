#!/usr/bin/env bash
# Save a snapshot, disturb the project, then ask what can be rebuilt.
# Uses its own temp HOME, so the real database, grants, git config and projects are never touched.
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build --quiet -p mosaic-cli
mosaic=$(realpath "${CARGO_TARGET_DIR:-target}/debug/mosaic")

tmp=$(realpath "$(mktemp -d)")
trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/home" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
repo="$HOME/project"
side="$HOME/project-side"
mkdir -p "$repo" "$HOME/.config/mosaic"
printf "[grants]\nread = ['%s']\n" "$HOME" > "$HOME/.config/mosaic/grants.toml"

git() { command git -C "$repo" -c user.name=demo -c user.email=demo@example.invalid "$@"; }
git init -q -b main
echo hello > "$repo/a.txt"
git add .
git commit -q -m init
git worktree add -q -b side "$side"
git branch other

echo '== snapshot save'
"$mosaic" snapshot save "$repo" --name demo
"$mosaic" snapshot list

echo '== disturb: switch branch, delete the linked worktree folder'
git switch -q other
rm -rf "$side"

state() { git status --porcelain --branch; git worktree list --porcelain; git for-each-ref; }
state > "$tmp/before"

echo '== plan restore'
"$mosaic" plan restore S-0001 | tee "$tmp/plan"

state > "$tmp/after"
grep -qF ': can rebuild: switch other -> main' "$tmp/plan" &&
  grep -qF ': can rebuild: add worktree on side' "$tmp/plan" &&
  cmp "$tmp/before" "$tmp/after" && [ ! -e "$side" ] ||
  { echo 'demo FAILED' >&2; exit 1; }
echo 'demo OK: both rebuilds reported, nothing changed'
