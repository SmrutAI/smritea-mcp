---
type: Overview
title: smritea-mcp
status: stable
tags:
- readme
stale_after: 2027-08-11
generated:
  by: Tushar Dwivedi
  at: 2026-12-14T08:39:16Z
---

# smritea-mcp


| Section | What it covers |
|---------|----------------|
| [Installation](#installation) | Installation |
| [CLI Commands](#cli-commands) | CLI Commands |
| [Configuration](#configuration) | smritea-mcp uses two files with separate responsibilities. |
| [Tools](#tools) | The four memory tools (add_memory, search_memories, get_memory, delete_memory)… |
| [Transports](#transports) | stdio and SSE modes, and how to start each |

MCP (Model Context Protocol) server for [smritea](https://smritea.ai). It gives AI assistants (Claude Code, Cursor, etc.) direct access to your smritea memory store.

---

## Installation

### Step 1 — Run Studio login

```bash
npx -y smritea-mcp login
```

This opens the browser and authenticates against your Studio account. It saves Studio tokens to `~/.smritea/auth.json`.

### Step 2 — Register the server with your AI client

**Claude Code**: add to `~/.claude.json` under the `mcpServers` key:

```json
{
  "mcpServers": {
    "smritea": {
      "command": "npx",
      "args": ["-y", "smritea-mcp", "serve"]
    }
  }
}
```

**Cursor / network-connected clients (SSE mode)**: start the server first, then point Cursor at it:

```bash
# Start the SSE server (default port 3000, runs in background)
npx -y smritea-mcp serve-sse &

# Custom port
npx -y smritea-mcp serve-sse 8080 &
```

Then add to `~/.cursor/mcp.json` (or Cursor Settings → MCP):

```json
{
  "mcpServers": {
    "smritea": {
      "url": "http://localhost:3000/sse"
    }
  }
}
```

> **Note**: `serve-sse` must be running before you start Cursor. Each client connection gets its own isolated session. You can connect multiple clients simultaneously on the same port.

### Step 3 — Select the active app (once per project)

In a conversation with Claude Code, run:

```
Use the list_apps tool, then use the select_app tool with app_id "<your-app-id>"
```

`list_apps` loads your real apps. It uses the Smritea Studio API client and the login token from `~/.smritea/auth.json`. `select_app` stores `selected_app_id` in `~/.smritea/settings.json`. If the selected app has no stored API key yet, `select_app` creates one through the Studio API. It saves the key back to `~/.smritea/auth.json` using the name `smritea-plugin-<YYYY-MM-DD>`.

With `SMRITEA_DEV_CONFIG` on, a project-level `.smritea/settings.dev.json` can override `selected_app_id` and both base URLs for a specific project. See Configuration below.

---

## CLI Commands

| Command | Title | Description |
|---------|-------|-------------|
| `smritea-mcp serve` | Start the MCP server (stdio) | The default command, also run when no subcommand is given. It starts the MCP server over stdio and blocks, communicating via JSON-RPC on stdout. Claude Code launches this command. |
| `smritea-mcp serve-sse [port]` | Start the MCP server (SSE) | Starts the MCP server as an HTTP server using Server-Sent Events. It serves Cursor and other network-connected clients. Defaults to port `3000` if no port is given. |
| `smritea-mcp login` | Authenticate with Studio | Opens the browser and runs the OAuth PKCE flow against Studio. It saves the resulting access and refresh tokens to `auth.json`. |
| `smritea-mcp configure` | Interactive setup wizard | Guided terminal setup. It logs in first if needed. It asks whether to configure at the user or project level. It lets you pick a Studio app, provisioning an API key if one isn't already stored. It prompts for your name, a project name, and up to 3 tags. Each answer is saved immediately. Re-running it shows your current values before asking whether to change them. |
| `smritea-mcp init` | Removed | No longer does anything. Prints a message directing you to run `login` and then use the `select_app` tool. It exits with an error. |

---

## Configuration

smritea-mcp uses two files with separate responsibilities.

### `~/.smritea/auth.json` (account secrets)

Stores Studio access and refresh tokens, account identity, and per-app API keys (`apps`). It holds nothing meant to be shared. Never commit this file.

### `settings.json` (selection and URLs — safe to commit)

Stores `selected_app_id`, `studio_base_url`, `memory_base_url`, `auth_file_path` (optional, where this settings file says `auth.json` should be read from), `project_name`, `actor_name`, `tags`, and `preferences`. Contains no secrets, so it's safe to check into a project's version control.

Resolved from exactly one of two locations, the whole file at once, never merged field-by-field:

- `~/.smritea/settings.json`: the default, used whenever `SMRITEA_DEV_CONFIG` is off.
- `.smritea/settings.dev.json` (in the current working directory): used instead of the user-level file, in full. This happens only when `SMRITEA_DEV_CONFIG` is on and this project file exists. If `SMRITEA_DEV_CONFIG` is on but no project-level file exists, the user-level `~/.smritea/settings.dev.json` is used instead. The on-state user-level file is therefore always `settings.dev.json`, never `settings.json`.

### Environment variable

| Variable | Purpose | Default |
|----------|---------|---------|
| `SMRITEA_DEV_CONFIG` | Switches the settings file name to `settings.dev.json`. It enables reading a project-level `.smritea/settings.dev.json` instead of the user-level one, when present. Empty, `0`, and `false` (any case) leave it off. It is not a value override. It only selects which settings file to read. | unset (always use the user-level file) |

The MCP resolves the selected app from the active `settings.json`. It then resolves the app API key from `~/.smritea/auth.json.apps[selected_app_id].api_key`, or from wherever that settings file's `auth_file_path` points instead.

### Trace ID

Each server process generates one Trace ID when it starts and sends it as the `X-Trace-ID` header on every memory call (`add_memory`, `search_memories`, `get_memory`, `delete_memory`). The value is `<UTC start time as YYYYMMDDTHHMMSS>.smritea-mcp`, for example `20261017T110203.smritea-mcp`. All calls from one process share the same value, including calls from several SSE clients connected to one `serve-sse` process. Restarting the server generates a new one. The value cannot be changed by a setting or an environment variable.

---

## Tools

The four memory tools (`add_memory`, `search_memories`, `get_memory`, `delete_memory`) check
the account setup before calling the API. The check covers login, selected app, API key, your name, and project name. If anything
is missing, the tool returns actionable setup guidance instead of a raw SDK error.

Every optional tool parameter accepts `null` or omission as "not provided". It then falls back to its configured
default. None of them throw on a nullish input. For string parameters, `""` (and whitespace-only text) is
also "not provided". Number, enum, object, and array parameters do not accept `""`. It fails validation.

When the access token has expired, the memory tools renew it automatically before the call. Renewal
failures are reported by cause, so the AI sees exactly what went wrong:

- **HTTP 401** (refresh token expired or revoked): the only case treated as a dead session. Returns a
  clear "run `smritea-mcp login` to re-authenticate" message.
- **Any other 4xx/5xx**: reports the real HTTP status plus the server's `code` and `message` from
  the response body. It suggests a retry.
- **Network / transport error** (no response received): reported as a connectivity problem to check and
  retry.
- **HTTP 200 with no access token**: reported as an unexpected response from the auth service.

### `select_app`

Set the active smritea app for the current project. All subsequent memory operations in this project will use the specified app.

Writes the currently active settings file. This is `settings.json` at user level by default. It is the project-level `.smritea/settings.dev.json` when `SMRITEA_DEV_CONFIG` is on and that file exists.

**Parameters**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `app_id` | string | Yes | The smritea app ID (e.g. `app_abc123`) |
| `app_name` | string | No | Optional display name for the app |

**Example**

```
Use the select_app tool with app_id "app_abc123" and app_name "My Project"
```

---

### `list_apps`

List real Studio apps for the logged-in Studio account.

It uses the Smritea Studio API client with the login token from `~/.smritea/auth.json`.

**Parameters**: none

---

### `add_memory`

Add a memory to the active smritea app. The text is saved as one conversation message.
The actor fields describe the speaker of that message.

**Parameters**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `content` | string | Yes | The memory content to store |
| `actor_id` | string | No | Speaker ID. Omit for your own memory. It defaults to your configured email. |
| `actor_type` | string | No | `user`, `agent`, or `system`. Defaults to `user`. |
| `actor_name` | string | No | Speaker name, up to 255 characters. Defaults to your configured name. |
| `document_identifier` | string | No | Your identifier for the document this memory belongs to |
| `metadata` | object | No | Key-value metadata |
| `event_occurred_at` | string | No | When the content occurred. RFC 3339, UTC, suffix `Z`, whole seconds. |
| `importance` | number | No | Memory importance from `0.0` to `1.0` |
| `decay_function` | string | No | `none`, `exponential`, `linear`, or `gaussian`. Omit to use the app decay. |
| `decay_rate_per_day` | number | Only with `exponential` | Greater than `0`. The weight is e^(-rate × age in days). |
| `decay_zero_after_days` | number | Only with `linear` | Greater than `0`. The weight reaches `0` at this age in days. |
| `decay_scale_days` | number | Only with `gaussian` | Greater than `0`. The weight is about `0.37` at this age in days. |

For another named person, set `actor_name` and leave `actor_id` unset. The `actor_id` becomes a
lowercase hyphenated slug of the name, such as `harry-potter`. The same name gives the same ID.

Your configured project name is added to `metadata` as `project_name`.

**Result.** The tool returns a job handle at once: the job id and its status. Memories are created
asynchronously and are not part of the result. Search for them later with `search_memories`.

A Quick app returns Chunk ids, not memory ids. Do not pass them to `get_memory` or `delete_memory`.

A fraction of a second in `event_occurred_at` is truncated. Any other form returns `INVALID_INSTANT`.

**Decay parameters.** Each decay function takes exactly one parameter. Set it with its function.
`none` takes no parameter. A parameter for another function is rejected. So is a parameter
without `decay_function`. A missing parameter is rejected too. Each rejection returns an
`Invalid request` error, and no memory is stored. A value of `0` or less fails input validation.

| `decay_function` | Parameter it takes |
|------------------|--------------------|
| `none` | none |
| `exponential` | `decay_rate_per_day` |
| `linear` | `decay_zero_after_days` |
| `gaussian` | `decay_scale_days` |

**Example**

```
Add a memory: "User prefers dark mode and uses vim keybindings"
with decay_function "exponential" and decay_rate_per_day 0.01
```

---

### `search_memories`

Search for memories semantically. Returns results ranked by relevance score.

Search has no actor filter. The `actor_id` and `actor_name` you pass only say who is asking.
They help resolve pronouns and do not narrow the results. Omit both to send no requester identity.
They never default to your configured identity.

To restrict the search, use `document_id`, `source_type`, or `metadata_filter`.

Each result's memory has a `scope`. It holds the speaker (`actor_id`, `actor_type`, `actor_name`),
`document_id`, and `source_type`.

**Parameters**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `query` | string | Yes | Natural language search query |
| `actor_id` | string | No | Who is asking. Used for pronoun resolution only; never a filter. |
| `actor_name` | string | No | Name of who is asking, up to 255 characters. Never a filter. |
| `limit` | number | No | Result count, at least `1`. Must not exceed the server `top_n_max` (default 20). |
| `graph_depth` | number | No | Graph traversal depth, `1` to `5`. Omit for the system default. |
| `document_id` | string | No | Search only the memories of one document |
| `source_type` | string | No | How the memories were created: `conversation`, `document`, or `api` |
| `from_time` | string | No | Start of a time filter. Matches memories valid at or after it. |
| `to_time` | string | No | End of a time filter, inclusive. Matches memories valid at or before it. |
| `valid_at` | string | No | Matches memories valid at this instant. Not with `from_time` or `to_time`. |
| `metadata_filter` | object | No | Operator filter on memory metadata, such as `{"level": {"$gte": 4}}` |

**Time filters.** Time values are RFC 3339 in UTC. They use suffix `Z` and whole seconds, such as
`2024-01-01T00:00:00Z`. Use `from_time` or `to_time` alone for an open-ended range. A fraction of a
second is truncated. Any other form returns `INVALID_INSTANT`.

**Metadata filter.** Operators are `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`,
`$contains`, `$and`, `$or`, `$not`, and `"*"`. Values are strings or numbers.
`$contains` may return fewer results than `limit`.

**Example**

```
Search memories for "editor preferences", limit 5, source_type "conversation"
```

---

### `get_memory`

Retrieve a single memory by its ID.

**Parameters**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `memory_id` | string | Yes | The memory ID (e.g. `mem_abc123`) |

---

### `delete_memory`

Delete a memory by its ID. This action is irreversible.

**Parameters**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `memory_id` | string | Yes | The memory ID to delete |

---

## Transports

- **stdio** (default) suits Claude Code and local clients. Start it with `smritea-mcp serve`.
- **SSE** suits Cursor and network-connected clients. Start it with `smritea-mcp serve-sse`.

Login, token refresh and app selection take effect without restarting the server.
