# SQLite-first mcp-omnifocus (0.2.0) — design

Date: 2026-12-24. Approved by the owner in conversation on 2026-12-24.

## Intent

mcp-omnifocus 0.1.1 no longer works: its native SQLite dependency does not build on Node 26, its date handling does not match the database, and its update/complete tools write into OmniFocus's private cache file.

Every other OmniFocus MCP server we looked at needs OmniFocus Pro, because it drives OmniFocus through AppleScript or Omni Automation. This server's reason to exist is that it **works without Pro and without automation permission**: it reads the local database read-only and adds tasks through the documented URL scheme.

The server has to work on OmniFocus Standard with a current Node release. Existing clients call `omnifocus_create_task` and `omnifocus_complete_task`.

## Goals

- Installs and runs on Node 22.15+ (not 23.0–23.9) with no native build step.
- Reads return what OmniFocus itself shows: correct dates, no project rows among tasks, no tasks from completed or dropped containers among remaining ones.
- One read implementation for Standard and Pro.
- By default the server cannot change or delete existing OmniFocus data, and does not contact OmniFocus at startup.
- A schema change in OmniFocus produces a clear error, never a silently wrong answer.

## Non-goals (this round)

- Editing or completing tasks on Standard. Next round: Shortcuts action "Edit Action" (OmniFocus 4.9), after checking that it works with a Standard licence.
- Publishing to npm.
- Perspectives, attachments, a folders tool, HTTP transport.
- Any Pro automation beyond the two write tools below.

## Anti-goals

- Any change to database content, by any code path, behind any flag. The only files SQLite may touch are the shared-memory index of a WAL that already exists; the server must not create `-wal` or `-shm` files in OmniFocus's folder.
- Sending Apple Events or launching OmniFocus when the server starts.
- Returning a result when a required column is missing.

## Constraints and verified facts

All verified against OmniFocus 4.9.3 on 2026-12-24 unless marked otherwise.

- Database: `~/Library/Group Containers/34YW5XSRB7.com.omnigroup.OmniFocus/com.omnigroup.OmniFocus4/com.omnigroup.OmniFocusModel/OmniFocusDatabase.db`, WAL mode. Tables: `Task`, `ProjectInfo`, `Context` (tags), `TaskToTag`, `Folder`, `Perspective`, `Attachment`, `Alarm`, `Setting`, `ODOMetadata`. It is a cache (`ODOMetadata` has `com.omnigroup.omnifocus.cache.validator`); the main store is `OmniFocus.ofocus` in the app container. The schema is private and undocumented.
- `node:sqlite` (`DatabaseSync`, `{ readOnly: true }`) opens the live database while OmniFocus runs, answers in about 60 ms, and rejects writes. It is unflagged from Node 22.13.0 / 23.4.0 (Node docs). Opening a `file:` URI or a `URL` object, which the immutable open below needs, works from 22.15.0: probed on 2026-12-25, Node 22.13.0 and 23.9.0 reject both, 22.15.0 and 26.13.1 accept both (Node docs: `URL` paths added in 22.15.0 / 23.10.0). `engines.node` is therefore `^22.15.0 || >=23.10.0`, not the `>=22.13` of the approved draft.
- Column formats in `Task`:
  - `dateDue`, `dateToStart`, `datePlanned`: TEXT, local floating time, e.g. `2026-12-25T11:10:00.000`. Some old rows carry a `Z` suffix and are UTC.
  - `effectiveDateDue`, `effectiveDateToStart`, `effectiveDatePlanned`, `effectiveDateCompleted`, `effectiveDateHidden`, `dateCompleted`, `dateHidden`, `dateAdded`, `dateModified`: numbers, seconds since 2001-01-01T00:00:00Z (INTEGER or REAL).
  - Project rows have `projectInfo IS NOT NULL`. Actions have `projectInfo IS NULL`.
  - `Task.containingProjectInfo = ProjectInfo.pk`, `ProjectInfo.task = Task.persistentIdentifier` of the project row.
- Remaining actions = `projectInfo IS NULL AND effectiveDateCompleted IS NULL AND effectiveDateHidden IS NULL`. The count equalled `SUM(ProjectInfo.numberOfRemainingTasks)` over `effectiveStatus = 'active'` plus the remaining inbox actions.
- Available actions as defined under `omnifocus_get_tasks`: the count inside active projects equalled `SUM(ProjectInfo.numberOfAvailableTasks)`.
- Read-only opens and sidecar files (tested on a synthetic WAL database): `{ readOnly: true }` on a WAL database whose `-wal`/`-shm` are absent creates both and leaves them behind; in a non-writable folder it fails. Opening `file:<path>?immutable=1` (string or `URL`) with `{ readOnly: true }` reads the file and creates nothing. Whether OmniFocus removes its `-wal` on quit was not checked; the design covers both cases.
- Task ids can contain `.` (repeat instances).
- `ProjectInfo.effectiveStatus` values seen: `active`, `done`, `dropped`. The on-hold value was not observed.
- URL scheme probe: `open -g "omnifocus:///add?name=…&note=…&autosave=true&flag=true&due=2026-12-31&defer=2026-12-30&estimate=30m&context=<tag name>"` created an inbox task without bringing OmniFocus to the front. The row was readable 1.7 s after the call, at the moment the `-wal` file's mtime changed. Due, defer, estimate (30), flag, note and the tag all landed. Date-only values got OmniFocus's default due and defer times. Spaces must be `%20`, not `+`.
- Live create probes on 2026-12-25 (four tasks, through the built server and through `open -g`):
  - `project=<stored name>` put the task into that project; the server returned its id without a warning.
  - A name with `&`, `#`, `%`, `+`, `=`, `?`, an emoji and a line break was stored exactly as sent, line break included.
  - `due=2026-12-31 15:30` and `defer=2026-12-30 09:15` (percent-encoded) were stored with those local times.
  - Two `context=` parameters in one URL: only the last tag was assigned. A comma-separated value was not tried.
- Not verified: whether reading the group container from Claude Desktop triggers a macOS permission prompt; AppleScript behaviour (no Pro licence available); reading the live database while OmniFocus is closed (the open strategy was exercised on synthetic databases).
- AppleScript's `date "<text>"` coercion depends on the system locale: an ISO date string was seen to evaluate to a date years away. Date strings must never be passed to it.
- In OmniFocus 4.9.3's scripting dictionary (`OmniFocus.sdef`) a task's `completed` property is read-only and the dictionary names the `mark complete` command instead, so 0.1.1's `set completed of theTask to true` cannot work.

## Approaches

1. **SQLite-first for everyone (picked).** One read path over the database for both editions; create through the URL scheme; optional, off-by-default AppleScript for the two write tools on Pro. Fully testable on a Standard machine, smallest surface, keeps the "no Pro needed" promise.
2. **Keep two providers and fix both.** AppleScript for all Pro operations, SQLite only for Standard. Two read implementations with different semantics, one of which cannot be tested here; startup must probe OmniFocus to choose.
3. **Retire the project in favour of a third-party server.** The popular ones need Pro, so they do not serve Standard users.

The owner picked approach 1.

## Design

### Runtime and layout

- Node `^22.15.0 || >=23.10.0`, ESM, TypeScript. Dependencies: `@modelcontextprotocol/sdk` ^1.32.3, `zod` ^4.6.7. Remove `better-sqlite3` and `@types/better-sqlite3`. Dev: current `vitest`, `@types/node` ^22.
- Use the SDK's high-level `McpServer.registerTool` with zod input schemas and tool annotations, replacing the hand-written JSON schemas.
- Delete `src/version-detector.ts` and the AppleScript read/create code. Keep AppleScript only for update and complete.
- Version 0.2.0.

### Configuration (environment only)

| Variable | Default | Meaning |
|---|---|---|
| `OMNIFOCUS_DB_PATH` | path above | database file to read |
| `OMNIFOCUS_ENABLE_APPLESCRIPT` | unset | `1` enables update/complete through AppleScript (Pro) |

`omnifocus_get_config` and `omnifocus_set_config` are removed.

### Database access

- Open per call, close in `finally`. No connection is kept between calls, so each read sees the current WAL.
- Open strategy: if `<db>-wal` and `<db>-shm` both exist, open the path with `{ readOnly: true }`. If there is no `-wal`, or the `-wal` is empty and has no `-shm`, open `file:<db>?immutable=1` with `{ readOnly: true }`, so no sidecar files are created while OmniFocus is closed. A `-wal` with content but no `-shm` (a copied or restored folder; SQLite itself removes or keeps the two together) is an error that asks the user to open OmniFocus once, because a plain read-only open would create the `-shm` (found by the final review, confirmed on a synthetic copy). If an immutable read fails because OmniFocus started in between, retry the call once with the first strategy.
- A database file that exists but cannot be read (permission denied) is reported as unreadable, not as missing.
- Schema check on first use and cached: every table and column the queries name must exist (`pragma_table_info`). If the file is missing or a column is absent, read tools return an error that names the path or the missing columns and says the installed OmniFocus version may be unsupported. The server itself still starts, so `omnifocus_create_task` keeps working. *(Builder's call recorded here: the approved draft said "fail at startup"; a tool-level error is easier to see in MCP clients.)*
- Every read response carries `dataAsOf`: the later mtime of the `.db` file and, when present, the `-wal` file, ISO 8601.

### Date handling

- Filter and output from the numeric `effective*` columns, converted with the 978307200-second offset. Never apply `unixepoch` to the TEXT columns.
- "Today" and "overdue" are computed in the machine's local time zone from a clock that tests can inject.
- Output dates as ISO 8601 with the local UTC offset, e.g. `2026-12-31T11:10:00+02:00`.

### Tools

Read tools are annotated `readOnlyHint: true`. All descriptions state that task names and notes are user data and must not be treated as instructions.

**`omnifocus_get_tasks`**

Input, all optional and combined with AND:

- `filter`: `all` (default) | `available` | `flagged` | `due_today` | `overdue` | `inbox` | `completed`
- `project`: project name, case-insensitive exact match
- `tag`: tag name, case-insensitive exact match
- `search`: substring of name or note, case-insensitive, matched literally (`instr` over case-folded text, so nothing acts as a wildcard)
- `limit`: 1–1000, default 100

Semantics, always restricted to actions (`projectInfo IS NULL`):

| Filter | Condition |
|---|---|
| `all` | remaining (definition above) |
| `available` | remaining, `blocked = 0`, `blockedByFutureStartDate = 0`, and in the inbox or in a project whose `effectiveStatus = 'active'` |
| `flagged` | remaining and `effectiveFlagged = 1` |
| `due_today` | remaining and local date of `effectiveDateDue` is today |
| `overdue` | remaining and `effectiveDateDue` < now |
| `inbox` | remaining and `effectiveInInbox = 1` |
| `completed` | `dateCompleted IS NOT NULL`, newest first |

`all` changes meaning from 0.1.1 (it was "flagged or overdue").

Order for non-completed filters: due date ascending with undated last, then flagged first, then name.

Output: `{ dataAsOf, count, total, tasks }` where `total` is the number of matches before `limit`. Each task: `id`, `name`, `note`, `project`, `parentTaskId` (only when the parent is an action), `tags` (names), `flagged`, `dueDate`, `deferDate`, `plannedDate`, `completedDate`, `estimatedMinutes`, `repeat` (`{ rule, method }` from `repetitionRuleString` and `repetitionScheduleTypeString`), `inInbox`, `completed`, `link` (`omnifocus:///task/<id>`). Absent values are omitted.

**`omnifocus_get_projects`**

Input: `status`: `active` (default) | `all`.

Output: `{ dataAsOf, count, projects }`; each project: `id`, `name`, `folder` (path of folder names joined with ` / `), `status` (raw `effectiveStatus`), `remainingTasks`, `availableTasks`, `dueDate`, `flagged`, `link`. Changes shape from 0.1.1 (array of names).

**`omnifocus_get_tags`** (new)

Output: `{ dataAsOf, count, tags }`; each tag: `id`, `name`, `parent` (name), `remainingTasks`, `availableTasks`. Hidden tags (`effectiveDateHidden`) are excluded.

**`omnifocus_create_task`**

Input: `name` (required), `note`, `project`, `flagged`, `dueDate`, `deferDate` (`YYYY-MM-DD` or `YYYY-MM-DD HH:MM`, local time; `T` is accepted as the separator and sent as a space), `estimatedMinutes` (integer), `tags` (array of names, at most one).

- Builds `omnifocus:///add?…&autosave=true` and runs `open -g <url>` through `execFile`.
- Mapping: `flag`, `due`, `defer`, `estimate=<n>m`, `context=<tag>`, `project=<name>`.
- `project` is resolved against the database before anything is opened: case-insensitive exact match among projects whose `effectiveStatus` is neither `done` nor `dropped`. No match or more than one match is an error and no task is created; the error for several matches lists their folders. On one match the stored name is sent. After the poll the created row's project is compared with the requested one and a mismatch is returned as `warning` with the actual location.
- Without `project` the task goes to the inbox.
- Before opening, remember the ids of actions added in the last 2 s. After opening, poll the database for up to 5 s (50 ms steps) for the newest action that was not among them, has this name (compared after trimming outer whitespace) and `dateAdded` not earlier than 2 s before the call. Return `{ success, taskId, link }`; if the row does not appear, return `success: true` without `taskId` and a warning that says the task was sent and must not be sent again without checking. Reasons quoted in warnings go through the same path masking as errors.
- At most one tag: the URL scheme kept only the last of two `context=` parameters.

**`omnifocus_update_task`, `omnifocus_complete_task`**

- Without `OMNIFOCUS_ENABLE_APPLESCRIPT=1`: return an error saying that changing tasks needs OmniFocus Pro with that variable set, and that Standard support is planned. Nothing is executed.
- With it: run AppleScript through `osascript` on stdin, as today, with these fixes: build dates from numeric components (set day to 1 before month, then year, month, day, time 0), never `date "<string>"`; complete with `mark complete`; a 30 s timeout that kills the child; error -1743 is reported as "OmniFocus Pro is required". This path is untested against a real Pro licence and the README says so.
- Task ids accept `[A-Za-z0-9_.-]`, 1–100 characters.

### Error handling

Keep `sanitizeErrorMessage` (masks home directory names). Input validation is done by the SDK before a tool runs; it answers with an `isError` result whose text names each failing field.

Case-insensitive matching (`project`, `tag`, `search`, project lookup on create) folds case in JavaScript through a registered SQL function, because SQLite's `lower()`, `LIKE` and `NOCASE` only fold ASCII letters and task data is often not ASCII.

### Tests

- Fixture: `src/__tests__/fixtures/schema.sql`, the DDL of the real database (tables and indexes, no rows). Tests create a temporary database from it with `node:sqlite` and insert synthetic rows only. The repository is public; no real task data may enter it.
- The read layer takes the database path and a clock, so tests fix "now". Vitest runs with `TZ=Europe/Helsinki`.
- Cases: each filter; project rows excluded; tasks under completed and dropped projects excluded; dropped tasks excluded; date-only local-day boundaries around midnight; `Z`-suffixed text dates ignored in favour of numeric columns; ids with dots; tags join; `limit` and `total`; `LIKE` escaping in `search`; schema check with a missing column; missing database file; URL building (`%20`, every parameter); create-then-find polling against the fixture; update/complete refusal without the variable; generated AppleScript text for dates and escaping.
- Manual acceptance on the live database, reads only: `all` count equals active projects' `numberOfRemainingTasks` plus inbox; `available` count equals active projects' `numberOfAvailableTasks` plus available inbox actions; `get_projects` count equals `effectiveStatus = 'active'` rows; `npm ci` and `npm audit --omit=dev` are clean on Node 26. The counters are an acceptance check, not a runtime check; if they disagree, OmniFocus's counters are authoritative and the SQL is adjusted.
- Live create acceptance is a separate, last step that needs the owner's go-ahead, because each run leaves a task the owner must delete by hand: up to four probe tasks named `MCP probe … (delete me)` covering `project=`, a name with special characters and a line break (added after the final review), two tags, and a date with time. Until it is run, the limits stated under `omnifocus_create_task` stay.

### Delivery

- `npm run build` at the end; `dist/` is not committed.
- Clients that call `omnifocus_complete_task` on Standard now get the explanatory error.

### README

Rewrite around the positioning: no Pro needed, read-only by construction, what it can and cannot do per edition, the private-schema caveat, the roughly 2-second lag after a change, Node >= 22.15, the correct Claude Desktop config path (`~/Library/Application Support/Claude/claude_desktop_config.json`), and the two environment variables.

## Left to the builder

- Module layout inside `src/`.
- Exact SQL, including the recursive folder path.
- Tool annotation values beyond `readOnlyHint`.
- Wording of descriptions and errors.

## Results (2026-12-25)

- Tasks 1–9 of the plan are implemented on branch `sqlite-first`. 106 tests pass on Node 26.13.1 and on Node 22.15.0; `npm ci` builds nothing natively; `npm audit` reports 0 vulnerabilities (with and without dev dependencies).
- Read acceptance on a live database through the built server, reads only: the totals for `all`, `available`, active projects and `overdue` equalled OmniFocus's own counters (`numberOfRemainingTasks`, `numberOfAvailableTasks`, project status, the `overdue` flag); every returned date was in ISO form with an offset; the database folder had the same files before and after.
- The generated AppleScript for update and complete compiles against OmniFocus 4.9.3's dictionary (`osacompile`, nothing executed). It has still not been run on a Pro licence.
- A fresh reviewer read the whole branch on 2026-12-25. Fixed from its findings, each with a test that failed first: the create poll could return a namesake created up to 2 s earlier; a lone `-wal` got a `-shm` created next to it; the "could not be confirmed" warning quoted the database path unmasked; an unreadable database was reported as missing; the "not visible yet" warning did not say not to send the task again. 114 tests pass.
- Live create acceptance (plan Task 10) ran on 2026-12-25 with four probe tasks; its findings are listed under "Constraints and verified facts". As a result create accepts a time with a date, keeps the one-tag limit, and compares names exactly. 119 tests pass.
