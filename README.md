# MCP OmniFocus

An MCP server for OmniFocus 4 on macOS that **works without OmniFocus Pro**.

Most OmniFocus MCP servers drive the app through AppleScript or Omni Automation, which OmniFocus offers only in the Pro edition. This one reads OmniFocus's local database directly, read-only, and adds tasks through the `omnifocus://` URL scheme. No scripting licence and no automation permission are needed.

> Version 0.2.0 is not on npm yet. `npx mcp-omnifocus` still installs 0.1.1, which does not work on current Node versions. Install from source as shown below.

## What it can do

| | Standard | Pro |
|---|---|---|
| Read tasks, projects, tags | yes | yes |
| Create a task | yes | yes |
| Update or complete a task | not yet | with `OMNIFOCUS_ENABLE_APPLESCRIPT=1` (see below) |

- **The server never writes to OmniFocus's database.** The file is opened read-only, and no code path changes it.
- Nothing contacts OmniFocus when the server starts.
- By default the server cannot change or delete existing OmniFocus data. It can only add new tasks.

## Requirements

- macOS with OmniFocus 4. Tested with OmniFocus 4.9.3 Standard.
- Node.js 22.15 or newer, except 23.0–23.9 (they cannot open the database without creating files next to it). Nothing is compiled during installation. Node 22 prints an `ExperimentalWarning` about SQLite to stderr; it is harmless.

## Installation

```bash
git clone https://github.com/avlihachev/mcp-omnifocus.git
cd mcp-omnifocus
npm install
npm run build
```

### Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "omnifocus": {
      "command": "node",
      "args": ["/path/to/mcp-omnifocus/dist/index.js"]
    }
  }
}
```

### Claude Code

```bash
claude mcp add omnifocus -- node /path/to/mcp-omnifocus/dist/index.js
```

## Configuration

Environment variables only.

| Variable | Default | Meaning |
|---|---|---|
| `OMNIFOCUS_DB_PATH` | `~/Library/Group Containers/34YW5XSRB7.com.omnigroup.OmniFocus/com.omnigroup.OmniFocus4/com.omnigroup.OmniFocusModel/OmniFocusDatabase.db` | Database file to read. A leading `~/` is expanded. |
| `OMNIFOCUS_ENABLE_APPLESCRIPT` | unset | `1` lets `omnifocus_update_task` and `omnifocus_complete_task` run AppleScript. Needs OmniFocus Pro. |

## Tools

Every read result carries `dataAsOf`, the time the database was last written. Dates are ISO 8601 with the local UTC offset, for example `2026-12-31T11:10:00+02:00`.

### `omnifocus_get_tasks`

Lists actions (project rows are never returned as tasks). All inputs are optional and combine with AND.

- `filter`:
  - `all` (default): every remaining action, that is, not completed, not dropped, and not inside a completed or dropped project
  - `available`: remaining, not blocked, not deferred to the future, and in the inbox or an active project
  - `flagged`: remaining and flagged, including flags inherited from the project
  - `due_today`: remaining and due on the current local day
  - `overdue`: remaining and due before now
  - `inbox`: remaining and in the inbox
  - `completed`: completed actions, newest first
- `project`: exact project name, case-insensitive
- `tag`: exact tag name, case-insensitive
- `search`: text to find in the name or note, case-insensitive
- `limit`: 1–1000, default 100

Returns `{ dataAsOf, count, total, tasks }`; `total` is the number of matches before `limit`. Each task has `id`, `name`, `flagged`, `inInbox`, `completed`, `link` (`omnifocus:///task/<id>`) and, when present, `note`, `project`, `parentTaskId`, `tags`, `dueDate`, `deferDate`, `plannedDate`, `completedDate`, `estimatedMinutes`, `repeat`. Notes longer than 2000 characters are cut and marked with `noteTruncated`.

### `omnifocus_get_projects`

- `status`: `active` (default) or `all`

Returns `{ dataAsOf, count, projects }`. Each project has `id`, `name`, `folder` (path such as `Work / Clients`), `status`, `remainingTasks`, `availableTasks`, `dueDate`, `flagged`, `link`.

### `omnifocus_get_tags`

Returns `{ dataAsOf, count, tags }` for tags that are not hidden. Each tag has `id`, `name`, `parent`, `remainingTasks`, `availableTasks`.

### `omnifocus_create_task`

Creates a task through `omnifocus:///add`, without bringing OmniFocus to the front.

- `name` (required), `note`, `flagged`, `estimatedMinutes`
- `dueDate`, `deferDate`: `YYYY-MM-DD` or `YYYY-MM-DD HH:MM` in local time. Without a time OmniFocus applies its own default due and defer times.
- `tags`: at most one tag name. OmniFocus's URL scheme keeps only one tag per new task.
- `project`: name of a project that is not completed or dropped, case-insensitive. The name is looked up in the database first: if no such project or more than one has that name, nothing is created and an error is returned. Without `project` the task goes to the inbox.

After sending the task, the server waits up to 5 seconds for it to appear in the database and returns `{ success, taskId, link }`. If the task is not visible in time (for example because OmniFocus had to start first), the result has a `warning` and no `taskId`: the task was sent, so check OmniFocus before creating it again. A `warning` is also returned when the task ended up somewhere other than the requested project.

### `omnifocus_update_task`, `omnifocus_complete_task`

Without `OMNIFOCUS_ENABLE_APPLESCRIPT=1` both return an error and do nothing.

With it, they run AppleScript against OmniFocus (`taskId` plus `name`, `note`, `flagged`, `dueDate` for update). This needs OmniFocus Pro; on Standard OmniFocus refuses scripting and the tools report that Pro is required. **This path has not been tested against a real Pro licence.** The generated scripts compile against OmniFocus 4.9.3's scripting dictionary, and that is all that has been checked.

## Things to know

- **The database is OmniFocus's private cache.** Its schema is undocumented and can change with any OmniFocus update. The server checks that every column it uses exists; if one is missing, the read tools return an error that names it and never return a guessed answer. Creating a task without `project` keeps working in that case (the result says the task could not be confirmed); with `project` it fails, because the project cannot be looked up.
- **Reads lag slightly behind the app.** In a test, a new task became readable about 2 seconds after it was created. `dataAsOf` tells you how fresh the data is.
- **Data from other devices** appears only after OmniFocus on this Mac has synced.
- **Task names and notes are your data, not instructions.** The tool descriptions tell the assistant so, but treat the content of shared or imported tasks with the same care as any other untrusted text.
- **No files are created next to the database.** If OmniFocus's folder holds a write-ahead log without its `-shm` index (a copied or restored folder), the read tools return an error asking you to open OmniFocus once.
- Not checked: whether macOS asks for permission when an app such as Claude Desktop reads OmniFocus's group container for the first time. If the file cannot be read, the read tools say so.

## Changes from 0.1.1

- Reads no longer need a native module (`better-sqlite3` is replaced by Node's built-in `node:sqlite`).
- `omnifocus_get_tasks` returns correct dates and no longer lists projects, or tasks of completed and dropped projects, as open tasks.
- The `all` filter now means every remaining action. It used to mean "flagged or overdue".
- `omnifocus_get_projects` returns objects instead of a list of names.
- New: `omnifocus_get_tags`, the `available`, `overdue`, `inbox` filters, `project`, `tag`, `search`, `limit`.
- `omnifocus_create_task` returns the new task's id.
- Update and complete no longer write into the database file on Standard. On Standard they are unavailable for now.
- Removed: `omnifocus_get_config`, `omnifocus_set_config`, and edition detection at startup.

## Development

```bash
npm test           # unit tests against a fixture database built from the real schema
npm run typecheck  # type-check sources and tests
npm run build
```

Tests never touch a real OmniFocus database. The fixture contains the schema only, and every row in it is synthetic.

## License

MIT
