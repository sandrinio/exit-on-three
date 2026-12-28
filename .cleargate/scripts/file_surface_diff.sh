#!/usr/bin/env bash
# file_surface_diff.sh — Compare the files declared by the work item that owns
# the current branch against the staged files.
#
# Usage: file_surface_diff.sh [--story-file <path>] [--whitelist <path>]
#
# Environment:
#   SKIP_SURFACE_GATE=1    — bypass the gate (exit 0 always); the sole bypass.
#   CLEARGATE_REPO_ROOT    — override repo root (default: CWD git toplevel)
#
# Which item is checked (BUG-174):
#   story/<ID> branch (STORY, BUG, CR, HOTFIX) — that item, never state.json.
#     A missing document or an empty surface is refused. The item's own
#     document passes without being listed.
#   any other branch — delivery and sprint-run records pass; other files are
#     checked against the single in-flight item (Bouncing, QA Passed,
#     Architect Passed). Zero or several in flight: warn and pass.
#
# Surfaces are read by collision_surface.sh --gate (the one parser). Paths MUST
# be backtick-quoted (§6.3). Branch ids and document names are read with the
# grammar in lib/work-item-id.mjs.
#
# Sprint runtime state (.active sentinel, state.json) is resolved against the
# MAIN working tree, not CLEARGATE_REPO_ROOT/REPO_ROOT — see
# resolve_sprint_state_root() below. This makes the gate fire inside a linked
# worktree, where .active is gitignored and absent (§6.2).
#
# Exit codes:
#   0  — all staged files are on-surface or whitelisted, or the gate does not
#        apply — see enforcement.md §6.6 for the full exit-0 ledger
#   1  — off-surface files, or an item branch whose surface cannot be read

set -euo pipefail

# ---- Configuration ---------------------------------------------------------

REPO_ROOT="${CLEARGATE_REPO_ROOT:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)}"
WHITELIST_DEFAULT="${REPO_ROOT}/.cleargate/scripts/surface-whitelist.txt"

# SPRINT_STATE_ROOT: where sprint runtime state (.active sentinel, state.json)
# lives. Inside a linked worktree, REPO_ROOT is the worktree itself, but
# .cleargate/sprint-runs/.active is gitignored and written only into the MAIN
# working tree by init_sprint.mjs — so a worktree never sees it. Resolve the
# main working tree as the parent of `git rev-parse --git-common-dir`, which
# is absolute-and-unambiguous in a linked worktree and (with the fallback
# below) in a plain checkout too. The story file itself stays on REPO_ROOT —
# see find_item_doc() — so a self-amending surface committed in the
# worktree still takes effect in the same commit.
resolve_sprint_state_root() {
  local common parent
  # git >= 2.31: absolute, unambiguous, no CWD-relative normalisation needed.
  common="$(git -C "${REPO_ROOT}" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
  if [[ -z "${common}" ]]; then
    # Fallback for git < 2.31: --git-common-dir may be CWD-relative (e.g.
    # ".git" from the toplevel, "../.git" from a subdirectory).
    common="$(git -C "${REPO_ROOT}" rev-parse --git-common-dir 2>/dev/null || true)"
    if [[ -z "${common}" ]]; then
      echo "${REPO_ROOT}"
      return
    fi
    case "${common}" in
      /*) ;;
      *)  common="${REPO_ROOT}/${common}" ;;
    esac
  fi
  parent="$(cd "${common}/.." 2>/dev/null && pwd || true)"
  if [[ -n "${parent}" && -d "${parent}/.cleargate/sprint-runs" ]]; then
    echo "${parent}"
  else
    # Not a git repo, or a topology (e.g. --separate-git-dir) where "parent
    # of the common dir" is not the main working tree — preserve today's
    # behaviour rather than guess.
    echo "${REPO_ROOT}"
  fi
}
SPRINT_STATE_ROOT="$(resolve_sprint_state_root)"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

SPRINT_RUNS_DIR="${SPRINT_STATE_ROOT}/.cleargate/sprint-runs"
ACTIVE_SENTINEL="${SPRINT_RUNS_DIR}/.active"

# Parse args
STORY_FILE=""
WHITELIST_FILE="${WHITELIST_DEFAULT}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --story-file) STORY_FILE="$2"; shift 2 ;;
    --whitelist)  WHITELIST_FILE="$2"; shift 2 ;;
    *) shift ;;
  esac
done

# ---- Bypass check ----------------------------------------------------------

if [[ "${SKIP_SURFACE_GATE:-0}" == "1" ]]; then
  echo "[surface-gate] SKIP_SURFACE_GATE=1 — bypassing gate" >&2
  exit 0
fi

# ---- Get staged files -------------------------------------------------------

# --no-renames: a rename is a deletion plus an addition, so both sides are checked.
staged_files=()
while IFS= read -r -d '' f; do
  staged_files+=("$f")
done < <(git -C "${REPO_ROOT}" diff --cached --name-only --no-renames -z 2>/dev/null || true)

# Concluding a conflicted merge by hand: a file staged exactly as the other side has it came with
# that branch, not from this item. A merge without a conflict brings it in with no gate at all.
if [[ ${#staged_files[@]} -gt 0 ]] && git -C "${REPO_ROOT}" rev-parse -q --verify MERGE_HEAD >/dev/null 2>&1; then
  own_files=()
  while IFS= read -r -d '' f; do
    for s in "${staged_files[@]}"; do
      if [[ "$s" == "$f" ]]; then own_files+=("$f"); break; fi
    done
  done < <(git -C "${REPO_ROOT}" diff --cached --name-only --no-renames -z MERGE_HEAD 2>/dev/null || printf '%s\0' "${staged_files[@]}")
  staged_files=(${own_files[@]+"${own_files[@]}"})
fi

# ---- Work-item lookups -------------------------------------------------------

# item_helper branch-id <name>     — prints the id when <name> starts with a STORY, BUG, CR or HOTFIX id
# item_helper find-doc <id> <dir>… — prints the item document from the first directory that has one
# item_helper in-flight <state>    — prints the in-flight ids; fails when the state file is unreadable
item_helper() {
  node --input-type=module -e '
    import fs from "node:fs";
    import path from "node:path";
    import { pathToFileURL } from "node:url";
    const [lib, mode, arg, ...dirs] = process.argv.slice(1);
    if (mode === "in-flight") {
      const { stories } = JSON.parse(fs.readFileSync(arg, "utf8"));
      for (const [id, st] of Object.entries(stories)) {
        if (["Bouncing", "QA Passed", "Architect Passed"].includes(st?.state)) console.log(id);
      }
    } else {
      const { extractWorkItemIds } = await import(pathToFileURL(lib).href);
      const idOf = (text) => extractWorkItemIds(text)[0] ?? "";
      if (mode === "branch-id") {
        const id = idOf(arg);
        if (arg.startsWith(id) && /^(STORY|BUG|CR|HOTFIX)-/.test(id)) console.log(id);
      } else {
        for (const dir of dirs) {
          if (!fs.existsSync(dir)) continue;
          // Compare whole ids, so BUG-90 never claims the BUG-901 document.
          const found = fs.readdirSync(dir).sort().filter((f) => f.endsWith(".md") && idOf(f) === arg && f.startsWith(arg));
          const best = found.find((f) => f === `${arg}.md` || f.startsWith(`${arg}_`)) ?? found[0];
          if (best) { console.log(path.join(dir, best)); break; }
        }
      }
    }
  ' "${SCRIPT_DIR}/lib/work-item-id.mjs" "$@"
}

# The worktree is searched first (enforcement §6.1: a self-amending surface
# takes effect in the same commit), then the main checkout.
find_item_doc() {
  item_helper find-doc "$1" \
    "${REPO_ROOT}/.cleargate/delivery/pending-sync" \
    "${REPO_ROOT}/.cleargate/delivery/archive" \
    "${SPRINT_STATE_ROOT}/.cleargate/delivery/pending-sync" \
    "${SPRINT_STATE_ROOT}/.cleargate/delivery/archive"
}

warn_unresolved() {
  echo "[surface-gate] WARNING: No active story file found — $1 — skipping surface check" >&2
}

# ---- Resolve the item and its document ---------------------------------------

ITEM_ID=""
BRANCH=""

if [[ -z "${STORY_FILE}" ]]; then
  # Nothing staged — nothing to check
  if [[ ${#staged_files[@]} -eq 0 ]]; then
    exit 0
  fi

  if [[ ! -d "${REPO_ROOT}/.cleargate/delivery" && ! -d "${SPRINT_STATE_ROOT}/.cleargate/delivery" ]]; then
    warn_unresolved "no .cleargate/delivery/ directory, so the surface gate does not apply"
    exit 0
  fi

  # The branch decides first; state.json is only consulted off item branches.
  BRANCH="$(git -C "${REPO_ROOT}" symbolic-ref -q --short HEAD 2>/dev/null || true)"
  if [[ "${BRANCH}" == story/* ]]; then
    if ! ITEM_ID="$(item_helper branch-id "${BRANCH#story/}")"; then
      echo "[surface-gate] BLOCKED: cannot resolve the work item of branch ${BRANCH} (node and ${SCRIPT_DIR}/lib/work-item-id.mjs are required)" >&2
      exit 1
    fi
  fi

  if [[ -n "${ITEM_ID}" ]]; then
    STORY_FILE="$(find_item_doc "${ITEM_ID}" || true)"
    if [[ -z "${STORY_FILE}" ]]; then
      echo "[surface-gate] BLOCKED: branch ${BRANCH} — no work-item document found for ${ITEM_ID} under .cleargate/delivery/{pending-sync,archive}/" >&2
      echo "[surface-gate] Set SKIP_SURFACE_GATE=1 to bypass." >&2
      exit 1
    fi
  else
    # Non-item branch: records need no lookup.
    other_files=()
    for f in "${staged_files[@]}"; do
      case "${f}" in
        .cleargate/delivery/*|.cleargate/sprint-runs/*) ;;
        *) other_files+=("$f") ;;
      esac
    done
    if [[ ${#other_files[@]} -eq 0 ]]; then
      exit 0
    fi
    staged_files=("${other_files[@]}")

    sprint_id=""
    if [[ -f "${ACTIVE_SENTINEL}" ]]; then
      sprint_id="$(tr -d '[:space:]' < "${ACTIVE_SENTINEL}")"
    fi
    if [[ -z "${sprint_id}" ]]; then
      warn_unresolved "no active sprint"
      exit 0
    fi

    if ! command -v node >/dev/null 2>&1; then
      warn_unresolved "node is not on PATH"
      exit 0
    fi

    state_json="${SPRINT_RUNS_DIR}/${sprint_id}/state.json"
    if ! in_flight="$(item_helper in-flight "${state_json}" 2>/dev/null)"; then
      warn_unresolved "cannot read ${state_json}"
      exit 0
    fi
    if [[ -z "${in_flight}" ]]; then
      warn_unresolved "no item is in flight in ${sprint_id} (candidates: none)"
      exit 0
    fi
    if [[ "${in_flight}" == *$'\n'* ]]; then
      warn_unresolved "several items are in flight (candidates: $(echo "${in_flight}" | tr '\n' ' '))"
      exit 0
    fi

    ITEM_ID="${in_flight}"
    BRANCH=""
    STORY_FILE="$(find_item_doc "${ITEM_ID}" || true)"
    if [[ -z "${STORY_FILE}" ]]; then
      warn_unresolved "no document for in-flight item ${ITEM_ID}"
      exit 0
    fi
  fi
fi

if [[ ! -f "${STORY_FILE}" ]]; then
  warn_unresolved "${STORY_FILE} does not exist"
  exit 0
fi

# ---- Read the declared surface ------------------------------------------------

if [[ ! -f "${SCRIPT_DIR}/collision_surface.sh" ]]; then
  if [[ -n "${BRANCH}" && -n "${ITEM_ID}" ]]; then
    echo "[surface-gate] BLOCKED: branch ${BRANCH} — ${SCRIPT_DIR}/collision_surface.sh is missing, so the surface of ${ITEM_ID} cannot be read" >&2
    echo "[surface-gate] Set SKIP_SURFACE_GATE=1 to bypass." >&2
    exit 1
  fi
  echo "[surface-gate] WARNING: ${SCRIPT_DIR}/collision_surface.sh is missing — skipping surface check" >&2
  exit 0
fi

# Collect declared paths into array (portable bash 3.2 compat — no mapfile)
declared_paths=()
while IFS= read -r p; do
  [[ -n "$p" ]] && declared_paths+=("$p")
done < <(CLEARGATE_REPO_ROOT="${REPO_ROOT}" bash "${SCRIPT_DIR}/collision_surface.sh" "${STORY_FILE}" --gate 2>/dev/null || true)

if [[ ${#declared_paths[@]} -eq 0 ]]; then
  # Only an item branch carries both values here: it owns this document outright.
  if [[ -n "${BRANCH}" && -n "${ITEM_ID}" ]]; then
    echo "[surface-gate] BLOCKED: branch ${BRANCH} — ${ITEM_ID} declares no file surface in ${STORY_FILE} (paths must be backtick-quoted)" >&2
    echo "[surface-gate] Set SKIP_SURFACE_GATE=1 to bypass." >&2
    exit 1
  fi
  echo "[surface-gate] WARNING: No file paths found in ${STORY_FILE} — paths must be backtick-quoted — skipping surface check" >&2
  exit 0
fi

if [[ ${#staged_files[@]} -eq 0 ]]; then
  # Nothing staged — nothing to check
  exit 0
fi

# ---- The item's own document -------------------------------------------------

# On an item branch the resolved document passes: ticking its rows is part of the
# work. Only the copy in this checkout counts, so one resolved from the main
# checkout never admits its own removal here.
own_doc=""
if [[ -n "${BRANCH}" && -n "${ITEM_ID}" ]]; then
  rel=".cleargate/delivery/$(basename "$(dirname "${STORY_FILE}")")/$(basename "${STORY_FILE}")"
  if [[ "${REPO_ROOT}/${rel}" -ef "${STORY_FILE}" ]]; then
    own_doc="${rel}"
  fi
fi

# ---- Load whitelist ---------------------------------------------------------

whitelist_patterns=()
if [[ -f "${WHITELIST_FILE}" ]]; then
  while IFS= read -r line; do
    # Skip comments and blank lines
    [[ -z "${line}" || "${line}" =~ ^# ]] && continue
    whitelist_patterns+=("$line")
  done < "${WHITELIST_FILE}"
fi

# ---- Helper: match file against whitelist -----------------------------------

is_whitelisted() {
  local file="$1"
  local pattern
  for pattern in "${whitelist_patterns[@]+"${whitelist_patterns[@]}"}"; do
    # Use bash glob matching — convert ** to * for simple matching
    # Try direct fnmatch with case
    if [[ "${file}" == ${pattern} ]]; then
      return 0
    fi
    # Try: if pattern has **, match any path segment
    local simple_pat="${pattern//\*\*\//*/}"
    if [[ "${file}" == ${simple_pat} ]]; then
      return 0
    fi
    # Also: check if file path contains the pattern as suffix
    if [[ "${file}" == *"${pattern}" ]]; then
      return 0
    fi
  done
  return 1
}

# ---- Helper: normalize path for comparison ----------------------------------

normalize_path() {
  local p="$1"
  # Strip leading ./
  p="${p#./}"
  # If absolute path under REPO_ROOT, make it relative
  if [[ "${p}" == "${REPO_ROOT}/"* ]]; then
    p="${p#${REPO_ROOT}/}"
  fi
  echo "${p}"
}

# ---- Compare staged vs declared ---------------------------------------------

off_surface=()
for staged in "${staged_files[@]}"; do
  staged_norm="$(normalize_path "${staged}")"

  if [[ "${staged_norm}" == "${own_doc}" ]]; then
    continue
  fi

  # Check whitelist first
  if is_whitelisted "${staged_norm}"; then
    continue
  fi
  # Also check absolute path against whitelist
  if is_whitelisted "${REPO_ROOT}/${staged_norm}"; then
    continue
  fi

  # Check against declared surface
  found=0
  for declared in "${declared_paths[@]+"${declared_paths[@]}"}"; do
    declared_norm="$(normalize_path "${declared}")"
    if [[ "${staged_norm}" == "${declared_norm}" ]]; then
      found=1
      break
    fi
  done

  if [[ "${found}" == "0" ]]; then
    off_surface+=("${staged_norm}")
  fi
done

# ---- Report -----------------------------------------------------------------

if [[ ${#off_surface[@]} -eq 0 ]]; then
  exit 0
fi

# Off-surface files detected
echo "[surface-gate] BLOCKED: staged files outside the declared surface of ${ITEM_ID:-${STORY_FILE}}:" >&2
for f in "${off_surface[@]}"; do
  echo "  off-surface: ${f}" >&2
done
echo "[surface-gate] Commit blocked. Declare these files in the item document or open a CR:scope-change." >&2
echo "[surface-gate] Set SKIP_SURFACE_GATE=1 to bypass." >&2
exit 1
