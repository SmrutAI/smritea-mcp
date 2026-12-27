import { vi, describe, it, expect, beforeEach } from 'vitest';

// Mock the entire smritea-sdk module so we never import the real file: dependency.
// The mock classes must support instanceof checks, which vitest handles since
// vi.mock is hoisted to the top of the file.
vi.mock('smritea-sdk', () => {
  class SmriteaError extends Error {
    statusCode?: number;
    constructor(message: string, statusCode?: number) {
      super(message);
      this.name = 'SmriteaError';
      this.statusCode = statusCode;
    }
  }
  class SmriteaUnauthorizedError extends SmriteaError {
    constructor(message: string, statusCode?: number) {
      super(message, statusCode ?? 401);
      this.name = 'SmriteaUnauthorizedError';
    }
  }
  class SmriteaPaymentRequiredError extends SmriteaError {
    constructor(message: string, statusCode?: number) {
      super(message, statusCode ?? 402);
      this.name = 'SmriteaPaymentRequiredError';
    }
  }
  class SmriteaBadRequestError extends SmriteaError {
    constructor(message: string, statusCode?: number) {
      super(message, statusCode ?? 400);
      this.name = 'SmriteaBadRequestError';
    }
  }
  class SmriteaNotFoundError extends SmriteaError {
    constructor(message: string, statusCode?: number) {
      super(message, statusCode ?? 404);
      this.name = 'SmriteaNotFoundError';
    }
  }
  class SmriteaTooManyRequestsError extends SmriteaError {
    retryAfter?: number;
    constructor(message: string, statusCode?: number, retryAfter?: number) {
      super(message, statusCode);
      this.name = 'SmriteaTooManyRequestsError';
      this.retryAfter = retryAfter;
    }
  }
  return { SmriteaError, SmriteaUnauthorizedError, SmriteaPaymentRequiredError, SmriteaBadRequestError, SmriteaNotFoundError, SmriteaTooManyRequestsError, SmriteaClient: vi.fn() };
});

import { SmriteaError, SmriteaUnauthorizedError, SmriteaPaymentRequiredError, SmriteaTooManyRequestsError } from 'smritea-sdk';
import type { ResolvedConfig } from '../src/config.js';
import { AddMemoryInput, SearchMemoriesInput } from '../src/types.js';
import {
  formatError,
  handleAddMemory,
  handleSearchMemories,
  handleGetMemory,
  handleDeleteMemory,
} from '../src/tools/memory.js';

function makeConfig(overrides?: Partial<ResolvedConfig>): ResolvedConfig {
  return {
    memoryBaseUrl: 'https://api-us.smritea.ai',
    studioBaseUrl: 'https://api.smritea.ai',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// formatError
// ---------------------------------------------------------------------------
describe('formatError', () => {
  it('includes retry-after duration for SmriteaTooManyRequestsError with retryAfter', () => {
    const err = new SmriteaTooManyRequestsError('rate limited', 429, 10);
    const result = formatError(err);
    expect(result).toContain('retry after 10s');
  });

  it('omits retry-after when retryAfter is undefined', () => {
    const err = new SmriteaTooManyRequestsError('rate limited', 429);
    const result = formatError(err);
    expect(result).toContain('Rate limit exceeded');
    expect(result).not.toContain('retry after');
  });

  it('returns auth message for SmriteaUnauthorizedError', () => {
    const err = new SmriteaUnauthorizedError('unauthorized', 401);
    expect(formatError(err)).toContain('smritea-mcp login');
  });

  it('returns quota message for SmriteaPaymentRequiredError', () => {
    const err = new SmriteaPaymentRequiredError('no credits', 402);
    expect(formatError(err)).toContain('Organization admin');
  });

  it('returns server error message for plain SmriteaError', () => {
    const err = new SmriteaError('internal', 500);
    expect(formatError(err)).toContain('Server error');
  });

  it('returns String(err) for generic errors', () => {
    const err = new Error('boom');
    expect(formatError(err)).toBe('Error: boom');
  });

  it('handles non-Error values gracefully', () => {
    expect(formatError('something broke')).toBe('something broke');
  });
});

// ---------------------------------------------------------------------------
// handleAddMemory
// ---------------------------------------------------------------------------
describe('handleAddMemory', () => {
  let mockClient: { addConversation: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    mockClient = { addConversation: vi.fn() };
  });

  const identity: Partial<ResolvedConfig> = { firstPersonEmail: 'alice@example.com', actorName: 'Alice' };

  // Expected message and options of the one client.addConversation call; every key is listed so
  // toStrictEqual also proves that no other key is sent.
  const wantMessage = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    actorId: 'alice@example.com',
    actorType: 'user',
    actorName: 'Alice',
    content: 'hello',
    eventOccurredAt: undefined,
    ...overrides,
  });
  const wantOptions = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    documentIdentifier: undefined,
    metadata: undefined,
    relativeStanding: undefined,
    ...overrides,
  });

  const addCases: {
    name: string;
    input: AddMemoryInput;
    config?: Partial<ResolvedConfig>;
    message: Record<string, unknown>;
    options: Record<string, unknown>;
  }[] = [
    { name: 'default actor comes from the logged-in config', input: { content: 'hello' }, message: wantMessage(), options: wantOptions() },
    { name: 'explicit actor_id wins; name still defaults from config', input: { content: 'hello', actor_id: 'bob' }, message: wantMessage({ actorId: 'bob' }), options: wantOptions() },
    {
      name: 'actor_name alone is slugified into actor_id and sent as actorName',
      input: { content: 'hello', actor_name: 'Harry Potter' },
      message: wantMessage({ actorId: 'harry-potter', actorName: 'Harry Potter' }),
      options: wantOptions(),
    },
    {
      name: 'actor_name with no usable characters falls back to the config email',
      input: { content: 'hello', actor_name: '!!!' },
      message: wantMessage({ actorName: '!!!' }),
      options: wantOptions(),
    },
    { name: 'actor_id wins over actor_name for the id', input: { content: 'hello', actor_id: 'bob', actor_name: 'Harry Potter' }, message: wantMessage({ actorId: 'bob', actorName: 'Harry Potter' }), options: wantOptions() },
    { name: 'actor_type agent is passed through', input: { content: 'hello', actor_type: 'agent' }, message: wantMessage({ actorType: 'agent' }), options: wantOptions() },
    { name: 'actor_type system is passed through', input: { content: 'hello', actor_type: 'system' }, message: wantMessage({ actorType: 'system' }), options: wantOptions() },
    {
      name: 'null and blank actor fields are treated as omitted',
      input: { content: 'hello', actor_id: '  ', actor_type: null, actor_name: '' },
      message: wantMessage(),
      options: wantOptions(),
    },
    {
      name: 'explicit actor_id with no config name sends no actorName',
      input: { content: 'hello', actor_id: 'bob' },
      config: { actorName: undefined },
      message: wantMessage({ actorId: 'bob', actorName: undefined }),
      options: wantOptions(),
    },
    { name: 'document_identifier is passed as documentIdentifier', input: { content: 'hello', document_identifier: 'notes-2026' }, message: wantMessage(), options: wantOptions({ documentIdentifier: 'notes-2026' }) },
    { name: 'blank document_identifier is not sent', input: { content: 'hello', document_identifier: '  ' }, message: wantMessage(), options: wantOptions() },
    { name: 'null document_identifier is not sent', input: { content: 'hello', document_identifier: null }, message: wantMessage(), options: wantOptions() },
    {
      name: 'event_occurred_at is passed as the message eventOccurredAt',
      input: { content: 'hello', event_occurred_at: '2026-05-20T18:05:00Z' },
      message: wantMessage({ eventOccurredAt: '2026-05-20T18:05:00Z' }),
      options: wantOptions(),
    },
    { name: 'blank event_occurred_at is not sent', input: { content: 'hello', event_occurred_at: ' ' }, message: wantMessage(), options: wantOptions() },
    { name: 'metadata is passed through', input: { content: 'hello', metadata: { team: 'infra', level: 4 } }, message: wantMessage(), options: wantOptions({ metadata: { team: 'infra', level: 4 } }) },
    {
      name: 'project_name from config is merged into metadata',
      input: { content: 'hello', metadata: { team: 'infra' } },
      config: { projectName: 'alpha' },
      message: wantMessage(),
      options: wantOptions({ metadata: { team: 'infra', project_name: 'alpha' } }),
    },
    {
      name: 'project_name from config is sent when metadata is absent',
      input: { content: 'hello' },
      config: { projectName: 'alpha' },
      message: wantMessage(),
      options: wantOptions({ metadata: { project_name: 'alpha' } }),
    },
    {
      name: 'blank project_name from config is not sent',
      input: { content: 'hello' },
      config: { projectName: '  ' },
      message: wantMessage(),
      options: wantOptions(),
    },
    { name: 'importance 0 is preserved', input: { content: 'hello', importance: 0 }, message: wantMessage(), options: wantOptions({ relativeStanding: { importance: 0, decay: undefined } }) },
    {
      name: 'exponential decay maps decay_rate_per_day to ratePerDay',
      input: { content: 'hello', importance: 0.5, decay_function: 'exponential', decay_rate_per_day: 0.2 },
      message: wantMessage(),
      options: wantOptions({ relativeStanding: { importance: 0.5, decay: { function: 'exponential', ratePerDay: 0.2 } } }),
    },
    {
      name: 'linear decay maps decay_zero_after_days to zeroAfterDays',
      input: { content: 'hello', decay_function: 'linear', decay_zero_after_days: 30 },
      message: wantMessage(),
      options: wantOptions({ relativeStanding: { importance: undefined, decay: { function: 'linear', zeroAfterDays: 30 } } }),
    },
    {
      name: 'gaussian decay maps decay_scale_days to scaleDays',
      input: { content: 'hello', decay_function: 'gaussian', decay_scale_days: 14 },
      message: wantMessage(),
      options: wantOptions({ relativeStanding: { importance: undefined, decay: { function: 'gaussian', scaleDays: 14 } } }),
    },
    {
      name: 'decay none sends the function only',
      input: { content: 'hello', decay_function: 'none' },
      message: wantMessage(),
      options: wantOptions({ relativeStanding: { importance: undefined, decay: { function: 'none' } } }),
    },
    { name: 'null importance and null decay send no relativeStanding', input: { content: 'hello', importance: null, decay_function: null }, message: wantMessage(), options: wantOptions() },
  ];

  it.each(addCases)('calls client.addConversation with one message: $name', async ({ input, config, message, options }) => {
    mockClient.addConversation.mockResolvedValue({ memories: [] });

    const result = await handleAddMemory(mockClient as any, input, makeConfig({ ...identity, ...config }));

    expect(result.isError).toBeUndefined();
    expect(mockClient.addConversation).toHaveBeenCalledTimes(1);
    const [messages, opts] = mockClient.addConversation.mock.calls[0];
    expect(messages).toStrictEqual([message]);
    expect(opts).toStrictEqual(options);
  });

  it('returns an error and sends nothing when no identity resolves', async () => {
    const result = await handleAddMemory(mockClient as any, { content: 'hello' }, makeConfig());

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Identity is not configured');
    expect(mockClient.addConversation).not.toHaveBeenCalled();
  });

  it('returns the formatted SDK error when the create call fails', async () => {
    mockClient.addConversation.mockRejectedValue(new SmriteaTooManyRequestsError('slow down', 429, 3));

    const result = await handleAddMemory(mockClient as any, { content: 'hello' }, makeConfig(identity));

    expect(result.isError, 'an SDK error is an error result').toBe(true);
    expect(result.content[0].text).toBe('Rate limit exceeded. (retry after 3s) Wait a moment and try again.');
  });

  const addSchemaCases: { name: string; input: Record<string, unknown>; valid: boolean; absentKeys?: string[] }[] = [
    { name: 'content only', input: { content: 'x' }, valid: true },
    { name: 'empty content', input: { content: '' }, valid: false },
    { name: 'document_identifier and metadata', input: { content: 'x', document_identifier: 'd', metadata: { a: 1 } }, valid: true },
    {
      name: 'actor and event time fields are kept',
      input: { content: 'x', actor_id: 'a', actor_type: 'agent', actor_name: 'A', event_occurred_at: '2026-01-01T00:00:00Z' },
      valid: true,
    },
    { name: 'unknown actor_type', input: { content: 'x', actor_type: 'robot' }, valid: false },
    { name: 'importance above 1', input: { content: 'x', importance: 1.5 }, valid: false },
    { name: 'unknown decay_function', input: { content: 'x', decay_function: 'cubic' }, valid: false },
    { name: 'decay_rate_per_day of 0', input: { content: 'x', decay_function: 'exponential', decay_rate_per_day: 0 }, valid: false },
    { name: 'decay_function none', input: { content: 'x', decay_function: 'none' }, valid: true },
    {
      name: 'removed conversation_id, source_type and decay_factor are stripped',
      input: {
        content: 'x',
        conversation_id: 'c',
        source_type: 'api',
        decay_factor: 1,
      },
      valid: true,
      absentKeys: ['conversation_id', 'source_type', 'decay_factor'],
    },
  ];

  it.each(addSchemaCases)('AddMemoryInput schema: $name', ({ input, valid, absentKeys }) => {
    const parsed = AddMemoryInput.safeParse(input);
    expect(parsed.success).toBe(valid);
    if (parsed.success) {
      for (const key of absentKeys ?? []) {
        expect(parsed.data).not.toHaveProperty(key);
      }
    }
  });

  it('returns isError with retry-after on SmriteaTooManyRequestsError', async () => {
    mockClient.addConversation.mockRejectedValue(
      new SmriteaTooManyRequestsError('too fast', 429, 5),
    );

    const result = await handleAddMemory(
      mockClient as any,
      { content: 'test' },
      makeConfig(identity),
    );

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('retry after 5s');
  });

  it('returns isError on generic error', async () => {
    mockClient.addConversation.mockRejectedValue(new Error('network failure'));

    const result = await handleAddMemory(
      mockClient as any,
      { content: 'test' },
      makeConfig(identity),
    );

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('network failure');
  });
});

// ---------------------------------------------------------------------------
// handleAddMemory: returns the job handle at once, never polls
// ---------------------------------------------------------------------------
describe('handleAddMemory job handle', () => {
  const identity: Partial<ResolvedConfig> = { firstPersonEmail: 'alice@example.com', actorName: 'Alice' };

  const cases: { name: string; jobId: string; status: string }[] = [
    { name: 'queued handle', jobId: 'job_abc123', status: 'queued' },
    { name: 'processing handle', jobId: 'job_abc123', status: 'processing' },
    { name: 'completed handle (duplicate create)', jobId: 'job_abc123', status: 'completed' },
    { name: 'failed handle (duplicate create)', jobId: 'job_def456', status: 'failed' },
  ];

  it.each(cases)('$name', async ({ status, jobId }) => {
    // Tests: handleAddMemory with an accepted create; expects the job id and status at once, one
    // create call, and no read of the job (getIngestionJob) on the client.
    const addConversation = vi.fn().mockResolvedValue({ jobId, status });
    const getIngestionJob = vi.fn();

    const result = await handleAddMemory({ addConversation, getIngestionJob } as any, { content: 'hello' }, makeConfig(identity));

    expect(result.isError, 'a handle is a success result').toBeUndefined();
    expect(result.content).toStrictEqual([
      {
        type: 'text',
        text: `Ingestion job ${jobId} ${status}: memories are created asynchronously and are not returned by this call.`,
      },
    ]);
    expect(addConversation, 'exactly one create call').toHaveBeenCalledTimes(1);
    expect(getIngestionJob, 'add_memory never polls the job').not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// handleSearchMemories
// ---------------------------------------------------------------------------
describe('handleSearchMemories', () => {
  let mockClient: { search: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    mockClient = { search: vi.fn() };
  });

  it('returns "No memories found." for empty results', async () => {
    mockClient.search.mockResolvedValue([]);

    const result = await handleSearchMemories(mockClient as any, { query: 'anything' });

    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toBe('No memories found.');
  });

  it('returns JSON with score and memory fields for non-empty results', async () => {
    mockClient.search.mockResolvedValue([
      { score: 0.95, memory: { id: 'mem_1', content: 'relevant' } },
      { score: 0.80, memory: { id: 'mem_2', content: 'somewhat' } },
    ]);

    const result = await handleSearchMemories(mockClient as any, { query: 'test query' });

    expect(result.isError).toBeUndefined();
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].score).toBe(0.95);
    expect(parsed[0].memory.id).toBe('mem_1');
    expect(parsed[1].score).toBe(0.80);
  });

  const speakerCases: { name: string; input: SearchMemoriesInput; wantSpeaker: string | undefined }[] = [
    { name: 'no actor sends no speakerActorId (never defaults to the configured identity)', input: { query: 'q' }, wantSpeaker: undefined },
    { name: 'blank actor_id sends no speakerActorId', input: { query: 'q', actor_id: '  ' }, wantSpeaker: undefined },
    { name: 'actor_id is the speakerActorId', input: { query: 'q', actor_id: 'bob' }, wantSpeaker: 'bob' },
    { name: 'actor_name is slugified into the speakerActorId', input: { query: 'q', actor_name: 'Harry Potter' }, wantSpeaker: 'harry-potter' },
    { name: 'actor_id wins over actor_name', input: { query: 'q', actor_id: 'bob', actor_name: 'Harry Potter' }, wantSpeaker: 'bob' },
  ];

  it.each(speakerCases)('speaker: $name', async ({ input, wantSpeaker }) => {
    mockClient.search.mockResolvedValue([]);

    await handleSearchMemories(mockClient as any, input);

    const [query, opts] = mockClient.search.mock.calls[0];
    expect(query).toBe(input.query);
    expect(opts.speakerActorId).toBe(wantSpeaker);
    // The speaker is never a filter: scope holds only the document filters.
    expect(Object.keys(opts.scope).sort()).toEqual(['documentId', 'sourceType']);
  });

  const scopeCases: {
    name: string;
    input: SearchMemoriesInput;
    want: { documentId: string | undefined; sourceType: string | undefined };
  }[] = [
    { name: 'omitted filters are not sent', input: { query: 'q' }, want: { documentId: undefined, sourceType: undefined } },
    { name: 'null filters are not sent', input: { query: 'q', document_id: null, source_type: null }, want: { documentId: undefined, sourceType: undefined } },
    { name: 'blank document_id is not sent', input: { query: 'q', document_id: '  ' }, want: { documentId: undefined, sourceType: undefined } },
    { name: 'document_id is passed as documentId', input: { query: 'q', document_id: 'doc_1' }, want: { documentId: 'doc_1', sourceType: undefined } },
    { name: 'source_type conversation', input: { query: 'q', source_type: 'conversation' }, want: { documentId: undefined, sourceType: 'conversation' } },
    { name: 'source_type document', input: { query: 'q', source_type: 'document' }, want: { documentId: undefined, sourceType: 'document' } },
    { name: 'source_type api', input: { query: 'q', source_type: 'api' }, want: { documentId: undefined, sourceType: 'api' } },
    { name: 'both filters together', input: { query: 'q', document_id: 'doc_1', source_type: 'document' }, want: { documentId: 'doc_1', sourceType: 'document' } },
  ];

  it.each(scopeCases)('scope: $name', async ({ input, want }) => {
    mockClient.search.mockResolvedValue([]);

    await handleSearchMemories(mockClient as any, input);

    const [, opts] = mockClient.search.mock.calls[0];
    expect(opts.scope).toStrictEqual(want);
  });

  it('does not inject a project_name metadata filter', async () => {
    mockClient.search.mockResolvedValue([]);

    await handleSearchMemories(mockClient as any, { query: 'q' });

    const [, opts] = mockClient.search.mock.calls[0];
    expect(opts.metadataFilter).toBeUndefined();
  });

  it('returns isError on failure', async () => {
    mockClient.search.mockRejectedValue(new SmriteaError('forbidden', 403));

    const result = await handleSearchMemories(mockClient as any, { query: 'test' });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Server error');
  });
});

// ---------------------------------------------------------------------------
// SearchMemoriesInput schema
// ---------------------------------------------------------------------------
describe('SearchMemoriesInput', () => {
  const removedKeys = ['actor_type', 'conversation_id', 'participant_ids'];
  const schemaCases: { name: string; input: Record<string, unknown>; valid: boolean; keptKeys?: string[]; absentKeys?: string[] }[] = [
    { name: 'query only', input: { query: 'q' }, valid: true },
    { name: 'empty query', input: { query: '' }, valid: false },
    { name: 'document_id and source_type', input: { query: 'q', document_id: 'd', source_type: 'document' }, valid: true, keptKeys: ['document_id', 'source_type'] },
    { name: 'unknown source_type', input: { query: 'q', source_type: 'email' }, valid: false },
    { name: 'speaker fields actor_id and actor_name are kept', input: { query: 'q', actor_id: 'a', actor_name: 'A' }, valid: true, keptKeys: ['actor_id', 'actor_name'] },
    {
      name: 'removed actor_type, conversation_id and participant_ids are stripped',
      input: { query: 'q', actor_type: 'user', conversation_id: 'c', participant_ids: ['a'] },
      valid: true,
      absentKeys: removedKeys,
    },
  ];

  it.each(schemaCases)('$name -> valid=$valid', ({ input, valid, keptKeys, absentKeys }) => {
    const parsed = SearchMemoriesInput.safeParse(input);
    expect(parsed.success).toBe(valid);
    if (parsed.success) {
      for (const key of keptKeys ?? []) {
        expect(parsed.data).toHaveProperty(key);
      }
      for (const key of absentKeys ?? []) {
        expect(parsed.data).not.toHaveProperty(key);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// handleGetMemory
// ---------------------------------------------------------------------------
describe('handleGetMemory', () => {
  let mockClient: { get: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    mockClient = { get: vi.fn() };
  });

  it('returns formatted memory JSON on success', async () => {
    const memoryPayload = { id: 'mem_42', content: 'stored fact' };
    mockClient.get.mockResolvedValue(memoryPayload);

    const result = await handleGetMemory(
      mockClient as any,
      { memory_id: 'mem_42' },
    );

    expect(result.isError).toBeUndefined();
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.id).toBe('mem_42');
    expect(parsed.content).toBe('stored fact');
  });

  it('returns isError on failure', async () => {
    mockClient.get.mockRejectedValue(new SmriteaError('not found', 404));

    const result = await handleGetMemory(
      mockClient as any,
      { memory_id: 'mem_missing' },
    );

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Server error');
  });
});

// ---------------------------------------------------------------------------
// handleDeleteMemory
// ---------------------------------------------------------------------------
describe('handleDeleteMemory', () => {
  let mockClient: { delete: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    mockClient = { delete: vi.fn() };
  });

  it('returns confirmation message on success', async () => {
    mockClient.delete.mockResolvedValue(undefined);

    const result = await handleDeleteMemory(
      mockClient as any,
      { memory_id: 'mem_1' },
    );

    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toBe('Memory mem_1 deleted.');
  });

  it('returns isError on failure', async () => {
    mockClient.delete.mockRejectedValue(new Error('server error'));

    const result = await handleDeleteMemory(
      mockClient as any,
      { memory_id: 'mem_1' },
    );

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('server error');
  });
});
