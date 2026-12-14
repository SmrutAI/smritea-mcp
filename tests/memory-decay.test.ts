import { vi, describe, it, expect, beforeEach } from 'vitest';

// Mock the smritea-sdk module so the real SDK is never loaded. The handlers only use the error
// classes on the error path, so one plain Error subclass stands in for each of them.
vi.mock('smritea-sdk', () => {
  class SmriteaError extends Error {}
  return {
    SmriteaError,
    SmriteaUnauthorizedError: SmriteaError,
    SmriteaPaymentRequiredError: SmriteaError,
    SmriteaTooManyRequestsError: SmriteaError,
    SmriteaBadRequestError: SmriteaError,
    SmriteaNotFoundError: SmriteaError,
    SmriteaClient: vi.fn(),
  };
});

import type { RelativeStanding, SmriteaClient } from 'smritea-sdk';
import type { ResolvedConfig } from '../src/config.js';
import { AddMemoryInput, SearchMemoriesInput } from '../src/types.js';
import { handleAddMemory, handleSearchMemories } from '../src/tools/memory.js';

type AddArgs = Parameters<SmriteaClient['addConversation']>;
type SearchArgs = Parameters<SmriteaClient['search']>;

function makeConfig(): ResolvedConfig {
  return {
    memoryBaseUrl: 'https://api-us.smritea.ai',
    studioBaseUrl: 'https://api.smritea.ai',
    firstPersonEmail: 'alice@example.com',
    actorName: 'Alice',
  };
}

function addInput(extra: Partial<AddMemoryInput>): AddMemoryInput {
  return { content: 'memory', ...extra };
}

let mockClient: { addConversation: ReturnType<typeof vi.fn>; search: ReturnType<typeof vi.fn> };
let client: SmriteaClient;

beforeEach(() => {
  mockClient = { addConversation: vi.fn(), search: vi.fn() };
  client = mockClient as unknown as SmriteaClient;
});

// ---------------------------------------------------------------------------
// decay mapping: each decay_function becomes the matching SDK Decay variant
// ---------------------------------------------------------------------------
describe('handleAddMemory decay mapping', () => {
  const decayCases: { name: string; input: Partial<AddMemoryInput>; want: unknown }[] = [
    { name: 'none', input: { decay_function: 'none' }, want: { function: 'none' } },
    {
      name: 'exponential',
      input: { decay_function: 'exponential', decay_rate_per_day: 0.5 },
      want: { function: 'exponential', ratePerDay: 0.5 },
    },
    {
      name: 'linear',
      input: { decay_function: 'linear', decay_zero_after_days: 30 },
      want: { function: 'linear', zeroAfterDays: 30 },
    },
    {
      name: 'gaussian',
      input: { decay_function: 'gaussian', decay_scale_days: 7 },
      want: { function: 'gaussian', scaleDays: 7 },
    },
  ];

  it.each(decayCases)('maps decay_function $name to the SDK decay', async ({ input, want }) => {
    mockClient.addConversation.mockResolvedValue({});

    await handleAddMemory(client, addInput(input), makeConfig());

    const [, opts] = mockClient.addConversation.mock.calls[0] as AddArgs;
    expect(opts.relativeStanding).toEqual({ decay: want });
  });
});

// ---------------------------------------------------------------------------
// relativeStanding: importance, decay, or nothing
// ---------------------------------------------------------------------------
describe('handleAddMemory relativeStanding', () => {
  const standingCases: { name: string; input: Partial<AddMemoryInput>; want: RelativeStanding | undefined }[] = [
    { name: 'importance only', input: { importance: 0.4 }, want: { importance: 0.4 } },
    {
      name: 'decay only',
      input: { decay_function: 'gaussian', decay_scale_days: 7 },
      want: { decay: { function: 'gaussian', scaleDays: 7 } },
    },
    { name: 'neither importance nor decay', input: {}, want: undefined },
  ];

  it.each(standingCases)('$name', async ({ input, want }) => {
    mockClient.addConversation.mockResolvedValue({});

    await handleAddMemory(client, addInput(input), makeConfig());

    const [, opts] = mockClient.addConversation.mock.calls[0] as AddArgs;
    expect(opts.relativeStanding).toEqual(want);
  });
});

// ---------------------------------------------------------------------------
// invalid decay combinations: rejected by the handler, SDK never called
// ---------------------------------------------------------------------------
describe('handleAddMemory invalid decay combinations', () => {
  const invalidCases: { name: string; input: Partial<AddMemoryInput>; fragment: string }[] = [
    {
      name: 'foreign parameter set',
      input: { decay_function: 'exponential', decay_rate_per_day: 1, decay_scale_days: 2 },
      fragment: 'remove decay_scale_days',
    },
    {
      name: 'own parameter missing for linear',
      input: { decay_function: 'linear' },
      fragment: 'requires decay_zero_after_days',
    },
    {
      name: 'zero value',
      input: { decay_function: 'gaussian', decay_scale_days: 0 },
      fragment: 'decay_scale_days must be greater than 0',
    },
    {
      name: 'negative value',
      input: { decay_function: 'exponential', decay_rate_per_day: -1 },
      fragment: 'decay_rate_per_day must be greater than 0',
    },
    {
      name: 'parameter without decay_function',
      input: { decay_rate_per_day: 1 },
      fragment: 'requires decay_function',
    },
    {
      name: 'none with a parameter',
      input: { decay_function: 'none', decay_zero_after_days: 3 },
      fragment: 'takes no parameter',
    },
  ];

  it.each(invalidCases)('rejects $name without calling the SDK', async ({ input, fragment }) => {
    const result = await handleAddMemory(client, addInput(input), makeConfig());

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(fragment);
    expect(mockClient.addConversation).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// time fields are forwarded unchanged
// ---------------------------------------------------------------------------
describe('time fields are forwarded unchanged', () => {
  const addTimeCases: { name: string; input: Partial<AddMemoryInput>; want: Record<string, string> }[] = [
    {
      name: 'event_occurred_at',
      input: { event_occurred_at: '2026-06-01T00:00:00Z' },
      want: { eventOccurredAt: '2026-06-01T00:00:00Z' },
    },
  ];

  it.each(addTimeCases)('add forwards $name on the message', async ({ input, want }) => {
    mockClient.addConversation.mockResolvedValue({});

    await handleAddMemory(client, addInput(input), makeConfig());

    const [messages] = mockClient.addConversation.mock.calls[0] as AddArgs;
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject(want);
  });

  const searchTimeCases: { name: string; input: Partial<SearchMemoriesInput>; want: Record<string, string> }[] = [
    { name: 'from_time', input: { from_time: '2026-06-01T00:00:00Z' }, want: { fromTime: '2026-06-01T00:00:00Z' } },
    { name: 'to_time', input: { to_time: '2026-06-30T23:59:59Z' }, want: { toTime: '2026-06-30T23:59:59Z' } },
    { name: 'valid_at', input: { valid_at: '2026-06-15T12:00:00Z' }, want: { validAt: '2026-06-15T12:00:00Z' } },
  ];

  it.each(searchTimeCases)('search forwards $name', async ({ input, want }) => {
    mockClient.search.mockResolvedValue([]);

    await handleSearchMemories(client, { query: 'q', ...input });

    const [, opts] = mockClient.search.mock.calls[0] as SearchArgs;
    expect(opts).toMatchObject(want);
  });
});

// ---------------------------------------------------------------------------
// schema: the flat decay inputs accept only the allowed values
// ---------------------------------------------------------------------------
describe('AddMemoryInput decay schema', () => {
  const schemaCases: { name: string; input: Record<string, unknown>; valid: boolean }[] = [
    { name: 'none with no parameter', input: { decay_function: 'none' }, valid: true },
    { name: 'exponential with a positive rate', input: { decay_function: 'exponential', decay_rate_per_day: 2 }, valid: true },
    { name: 'exponential with zero rate', input: { decay_function: 'exponential', decay_rate_per_day: 0 }, valid: false },
    { name: 'linear with a negative value', input: { decay_function: 'linear', decay_zero_after_days: -1 }, valid: false },
    { name: 'unknown decay_function', input: { decay_function: 'sigmoid' }, valid: false },
  ];

  it.each(schemaCases)('$name -> valid=$valid', ({ input, valid }) => {
    const parsed = AddMemoryInput.safeParse({ content: 'memory', ...input });
    expect(parsed.success).toBe(valid);
  });
});
