---
type: Overview
title: smritea-mcp (agent notes)
status: draft
tags:
- agents
- smritea-mcp
stale_after: 2027-08-11
generated:
  by: flow:docsmith-doc-author
  at: 2026-12-14T00:00:00Z
---

# smritea-mcp (agent notes)

| Section | What it covers |
|---------|----------------|
| [Architecture](#architecture) | Client layers, per-call clients, fresh config reads, logging rule, transports |

Agent-facing notes for the MCP server. The user-facing guide is `modules/typescript/smritea-mcp/README.md`.

## Architecture

The server is a TypeScript MCP server that wraps two client layers.

- The customer `smritea-sdk` handles memory operations.
- The Smritea Studio API client handles login, app listing and API-key provisioning.

The memory tools call `smritea-sdk` through `modules/typescript/smritea-mcp/src/memory-client.ts#createMemoryClient`. The Studio client lives in `modules/typescript/smritea-mcp/src/tools/app.ts#DashboardApi`.

### Startup and per-call state

The server starts without requiring app selection. `modules/typescript/smritea-mcp/src/server.ts#createMcpServer` registers every tool at startup.

`list_apps` and `select_app` need only a valid session. Both run `modules/typescript/smritea-mcp/src/server.ts#guardedRefresh`, so they work right after login.

Each memory tool call creates a new `smritea-sdk` client. The server caches no client. Only the trace ID is fixed per process, in `modules/typescript/smritea-mcp/src/server.ts#MCP_TRACE_ID`.

`add_memory` calls `addConversation` once and returns the job handle (job id, status) at once. It never polls or waits.
The caller searches later. Do not reintroduce a bounded wait or any `getIngestionJob` read.

Every tool call reads config and auth fresh from disk. `modules/typescript/smritea-mcp/src/config.ts#loadConfig` reads `settings.json` and `auth.json`. `modules/typescript/smritea-mcp/src/auth.ts#refreshIfNeeded` reads `auth.json` again. Login, token refresh and app selection need no restart.

### Stdio logging rule

Stdout carries only JSON-RPC. All logging goes to stderr through `console.error`. No source file outside `_internal` writes to stdout. Never add `console.log`.

`modules/typescript/smritea-mcp/src/server.ts#startServer` connects the stdio transport.

```
AI assistant (Claude Code)
    ↕ JSON-RPC over stdio
smritea-mcp serve
    ↕ HTTPS
smritea TypeScript SDK  →  Smritea API
```

### SSE transport

`modules/typescript/smritea-mcp/src/sse.ts#startSseServer` runs a plain HTTP server. The default port is 3000, set in `modules/typescript/smritea-mcp/src/index.ts`.

- Clients open a persistent `GET /sse` EventStream to receive server messages.
- Clients send messages with `POST /messages?sessionId=<id>`.
- Each connection gets its own isolated `McpServer` from `createMcpServer`.
- The server keeps a map from session ID to transport. It removes the entry on close.
- An unknown session ID returns 404. A body that is not JSON returns 400.

```
AI assistant (Cursor / other)
    ↕ SSE stream (GET /sse) + POST /messages
smritea-mcp serve-sse
    ↕ HTTPS
smritea TypeScript SDK  →  Smritea API
```
