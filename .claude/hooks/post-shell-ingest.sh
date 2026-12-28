#!/usr/bin/env bash
# post-shell-ingest.sh — STORY-063-03: PostToolUse hook on the Bash tool.
#
# Edit/Write changes reach the wiki through stamp-and-gate.sh. Shell and CLI writes (git mv,
# mv, sed -i, `cleargate …`, scripts that commit) have no file_path in their payload, so this hook
# detects them by comparing a cheap git fingerprint with the one stored after its previous run:
#   HEAD + the dirty .cleargate/delivery/**/*.md paths + each dirty file's blob hash.
#
# No-op path (nothing changed): two or three git calls and NO node process. Slow path: the
# CLI (`cleargate hook shell-ingest`) works out the changed files, ingests them and prints one
# result line each; the lines go to the agent through `cleargate hook emit-context`.
#
# The hook never blocks: it exits 0 on every path.
set -u
INPUT="$(cat)"
. "$(dirname "${BASH_SOURCE[0]}")/lib/harness.sh"
REPO_ROOT="$(cg_repo_root claude-first "${INPUT}")"

# cleargate-pin: 0.40.0
# Resolve cleargate CLI (three-branch resolver — CR-009):
#   1. meta-repo dogfood dist (fastest; only present in ClearGate's own repo)
#   2. on-PATH binary (global install or shim)
#   3. pinned npx invocation (always works wherever Node is present)
if [ -f "${REPO_ROOT}/cleargate-cli/dist/cli.js" ]; then
  CG=(node "${REPO_ROOT}/cleargate-cli/dist/cli.js")
elif command -v cleargate >/dev/null 2>&1; then
  CG=(cleargate)
else
  CG=(npx -y "cleargate@0.40.0")
fi

# Host selection (claude by default; codex passes --host codex).
HOST="claude"
while [ $# -gt 0 ]; do
  case "$1" in
    --host)
      if [ $# -ge 2 ]; then
        HOST="$2"
        shift 2
      else
        shift 1
      fi
      ;;
    --host=*)
      HOST="${1#--host=}"
      shift 1
      ;;
    *)
      shift 1
      ;;
  esac
done

# An inherited GIT_DIR / GIT_WORK_TREE / GIT_INDEX_FILE would point git at another repo.
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
# --no-optional-locks: `git status` must not take index.lock while the agent's own command holds git.
G=(git --no-optional-locks -C "$REPO_ROOT" -c core.quotePath=false)
GLOB=':(glob).cleargate/delivery/**/*.md'
LOGDIR="${REPO_ROOT}/.cleargate/hook-log"
SNAP="${LOGDIR}/shell-ingest.snapshot"
LOCK="${LOGDIR}/shell-ingest.lock"
LOG="${LOGDIR}/shell-ingest.log"
MAGIC="cg-shell-ingest v1"
NL=$'\n'

# ── Fingerprint ────────────────────────────────────────────────────────────
HEAD="$("${G[@]}" rev-parse -q --verify HEAD 2>/dev/null)" || HEAD=""
if [ -z "$HEAD" ]; then
  # Unborn branch (fine) or not a repository (silent exit).
  "${G[@]}" rev-parse --git-dir >/dev/null 2>&1 || exit 0
  HEAD="none"
fi

# `status -z`: paths with spaces stay unquoted; a rename record carries one extra NUL field.
DIRTY_PATHS=()
SKIP=0
while IFS= read -r -d '' REC; do
  if [ "$SKIP" -eq 1 ]; then SKIP=0; continue; fi
  # Unresolved conflict (unmerged status): exit without writing the snapshot, like the merge guard.
  case "${REC:0:2}" in DD|AU|UD|UA|DU|AA|UU) exit 0 ;; esac
  case "${REC:0:2}" in R?|C?|?R|?C) SKIP=1 ;; esac
  P="${REC:3}"
  [ -f "${REPO_ROOT}/${P}" ] && DIRTY_PATHS+=("$P")
done < <("${G[@]}" status --porcelain=v1 -z -uall -- "$GLOB" 2>/dev/null)

BODY=""
if [ "${#DIRTY_PATHS[@]}" -gt 0 ]; then
  HASHES="$("${G[@]}" hash-object -- "${DIRTY_PATHS[@]}" 2>/dev/null)" || exit 0
  I=0
  while IFS= read -r H; do
    [ -n "$H" ] || continue
    BODY="${BODY}${H} ${DIRTY_PATHS[$I]}${NL}"
    I=$((I + 1))
  done <<< "$HASHES"
fi
F="${MAGIC}${NL}HEAD ${HEAD}${NL}${BODY}"

# Both sides go through $(...) so trailing newlines never matter.
OLD=""
[ -f "$SNAP" ] && OLD="$(<"$SNAP")"
[ "$OLD" = "$(printf '%s' "$F")" ] && exit 0

write_snapshot() {
  [ -d "$LOGDIR" ] || mkdir -p "$LOGDIR" 2>/dev/null
  printf '%s' "$F" > "${SNAP}.tmp.$$" 2>/dev/null && mv -f "${SNAP}.tmp.$$" "$SNAP" 2>/dev/null
  rm -f "${SNAP}.tmp.$$" 2>/dev/null
  return 0
}

# ── Mid-merge / mid-rebase: conflicted files are never parsed; the next call after it ends catches up.
GITPATHS="$("${G[@]}" rev-parse --path-format=absolute --git-path MERGE_HEAD --git-path rebase-merge --git-path rebase-apply 2>/dev/null)"
if [ -n "$GITPATHS" ]; then
  while IFS= read -r GP; do
    [ -n "$GP" ] && [ -e "$GP" ] && exit 0
  done <<< "$GITPATHS"
fi

# ── Cheap case: HEAD moved but no delivery file differs, same dirty set → record HEAD, done.
if [ -n "$OLD" ]; then
  OLD_NL="${OLD}${NL}"
  OLD_L1="${OLD_NL%%${NL}*}"
  OLD_REST="${OLD_NL#*${NL}}"
  OLD_L2="${OLD_REST%%${NL}*}"
  OLD_REST="${OLD_REST#*${NL}}"
  OLD_HEAD="${OLD_L2#HEAD }"
  if [ "$OLD_L1" = "$MAGIC" ] && [ "$OLD_L2" != "$OLD_HEAD" ] && [ "$OLD_HEAD" != "none" ] && [ "$HEAD" != "none" ] \
     && [ "${OLD_REST%${NL}}" = "${BODY%${NL}}" ]; then
    if "${G[@]}" diff --quiet "$OLD_HEAD" "$HEAD" -- "$GLOB" 2>/dev/null; then
      write_snapshot
      exit 0
    fi
  fi
fi

# ── Slow path. One run at a time: parallel subagents would race wiki/log.md's append.
[ -d "$LOGDIR" ] || mkdir -p "$LOGDIR" 2>/dev/null
OWN_LOCK=0
CTX=""
cleanup() {
  [ "$OWN_LOCK" -eq 1 ] && rmdir "$LOCK" 2>/dev/null
  [ -n "$CTX" ] && rm -f "$CTX" 2>/dev/null
  return 0
}
if ! mkdir "$LOCK" 2>/dev/null; then
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +2 2>/dev/null)" ]; then
    rmdir "$LOCK" 2>/dev/null
    mkdir "$LOCK" 2>/dev/null || exit 0
  else
    exit 0
  fi
fi
OWN_LOCK=1
trap cleanup EXIT

CTX="$(mktemp)" || exit 0
SINCE=()
[ -f "$SNAP" ] && SINCE=(--since "$SNAP")
"${CG[@]}" hook shell-ingest --repo-root "$REPO_ROOT" ${SINCE[@]+"${SINCE[@]}"} >"$CTX" 2>>"$LOG"
RC=$?
if [ "$RC" -ne 0 ]; then
  printf '%s\n' "⚠️ wiki ingest failed: cleargate hook shell-ingest exited ${RC} (older cleargate? see .cleargate/hook-log/shell-ingest.log)" >>"$CTX"
fi

if [ -s "$CTX" ]; then
  # Version-skew fallback: a cleargate without `hook emit-context` fails here; print the plain
  # lines (transcript only) rather than dropping them. The lines are buffered in a file, not piped,
  # so the fallback can still read them.
  "${CG[@]}" hook emit-context --host "$HOST" --event PostToolUse <"$CTX" 2>>"$LOG" || cat "$CTX"
fi

# Store the fingerprint taken BEFORE the ingest: a file changed while it ran is caught next time.
write_snapshot
exit 0
