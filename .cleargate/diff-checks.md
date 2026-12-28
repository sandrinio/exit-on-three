# Diff Checks

Past incidents a diff can repeat, one entry per `## CHK-NNN — <title>` heading. QA-Verify answers every entry whose trigger matches the item's diff with one `CHK-NNN: pass | fail | n/a — <evidence>` line in its `CHECKS:` block; a `fail`, or a matched id with no line, is `QA: FAIL`.

Entries belong to this repository. An agent proposes one when a bug is fixed or a lesson is applied; the owner confirms it before it is added. ClearGate ships this file with no entries and never overwrites it.

Each entry has these lines (example indented, so it is not an entry):

    ## CHK-001 — <title>
    - when: <glob>, <glob>
    - match: <regular expression>
    - check: <one sentence QA answers by running or reading something>
    - source: <work-item id>, <work-item id>

`when` (required) holds comma-separated globs over changed paths, relative to the repository root: `*` and `?` stay inside one path segment, `**` crosses segments. `match` (optional) is a JavaScript regular expression tested against the added lines of the files `when` matched; removed lines never match. `check` and `source` (at least one work-item id) are required.

Check this file with `node .cleargate/scripts/diff_checks.mjs lint`.
