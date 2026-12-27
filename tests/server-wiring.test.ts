import { vi, describe, it, expect } from 'vitest';

const { TRACE_ID, CONFIG, CLIENT } = vi.hoisted(() => ({
  TRACE_ID: '20261017T110203.smritea-mcp',
  CONFIG: { memoryBaseUrl: 'https://api-us.smritea.ai', studioBaseUrl: 'https://api.smritea.ai', apiKey: 'key', appId: 'app' },
  CLIENT: { marker: 'memory-client' },
}));

vi.mock('../src/config.js', () => ({
  buildMcpTraceId: vi.fn(() => TRACE_ID),
  loadConfig: vi.fn(() => CONFIG),
  verifyUserSetup: vi.fn(() => ({ ok: true, missing: [] })),
}));
vi.mock('../src/auth.js', () => ({ refreshIfNeeded: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../src/memory-client.js', () => ({ createMemoryClient: vi.fn(() => CLIENT) }));
vi.mock('../src/tools/app.js', () => ({ handleSelectApp: vi.fn(), handleListApps: vi.fn() }));
vi.mock('../src/tools/memory.js', () => ({
  handleAddMemory: vi.fn().mockResolvedValue({ content: [{ type: 'text', text: 'ok' }] }),
  handleSearchMemories: vi.fn(),
  handleGetMemory: vi.fn(),
  handleDeleteMemory: vi.fn(),
}));

import { createMemoryClient } from '../src/memory-client.js';
import { createMcpServer } from '../src/server.js';
import { handleAddMemory } from '../src/tools/memory.js';

type ToolHandler = (input: unknown, extra: unknown) => Promise<unknown>;

describe('production wiring of add_memory', () => {
  it('passes the process trace id to the memory client and no wait options to handleAddMemory', async () => {
    // Tests: the registered add_memory tool; expects the trace id on the client only, and exactly three handler arguments.
    const server = createMcpServer();
    const tools = (server as unknown as { _registeredTools: Record<string, { handler: ToolHandler }> })._registeredTools;

    await tools['add_memory'].handler({ content: 'hello' }, {});

    expect(createMemoryClient, 'client carries the trace id').toHaveBeenCalledWith(CONFIG, TRACE_ID);
    expect(handleAddMemory, 'handler gets client, input and config only').toHaveBeenCalledWith(
      CLIENT,
      expect.objectContaining({ content: 'hello' }),
      CONFIG,
    );
  });
});
