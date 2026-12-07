import { z } from 'zod';

export const AddMemoryInput = z.object({
  content: z.string().min(1).describe('The memory content to store'),
  actor_id: z.string().nullish().describe('Actor this memory belongs to. Omit for the user\'s own memory — it defaults to your configured identity. For another named person, set actor_name and leave this unset (actor_id is auto-derived from the name). null or empty string are treated as omitted; never invent a UUID or placeholder.'),
  actor_type: z
    .enum(['user', 'agent', 'system'])
    .nullish()
    .describe('Optional. Defaults to "user". Set "agent" or "system" only for a non-human actor.'),
  actor_name: z.string().max(255).nullish().describe('Display name of the actor. For a non-user actor (e.g. "Harry Potter"), set this — actor_id is derived from it. Omit for the user (defaults to your configured name). Max 255 chars.'),
  conversation_id: z.string().nullish().describe('Conversation ID to scope this memory to (UUID)'),
  source_type: z
    .enum(['conversation', 'document', 'api'])
    .nullish()
    .describe('Origin of the memory: "conversation", "document", or "api". Defaults to "api" when omitted.'),
  metadata: z.record(z.string(), z.unknown()).nullish().describe('Optional key-value metadata'),
  event_occurred_at: z
    .string()
    .nullish()
    .describe(
      'Instant when this content was created or occurred, as RFC 3339 in UTC with suffix Z and whole seconds (example: "2026-06-01T00:00:00Z"). A fraction of a second is truncated; any other form returns INVALID_INSTANT. Used by the extraction LLM to resolve relative expressions like "last year" or "yesterday". Defaults to the current time if omitted.',
    ),
  importance: z
    .number()
    .min(0)
    .max(1)
    .nullish()
    .describe('How important is this memory (0.0-1.0). Higher = ranks higher in search. Default: 1.0.'),
  decay_function: z
    .enum(['none', 'exponential', 'linear', 'gaussian'])
    .nullish()
    .describe(
      'Temporal decay of this memory: "none", "exponential", "linear", or "gaussian". Omit to use the app decay. Each function takes exactly one parameter: "exponential" takes decay_rate_per_day, "linear" takes decay_zero_after_days, "gaussian" takes decay_scale_days, and "none" takes no parameter.',
    ),
  decay_rate_per_day: z
    .number()
    .positive()
    .nullish()
    .describe(
      'Only with decay_function "exponential"; required there and rejected otherwise. Must be greater than 0. The weight is e^(-rate x age in days), so a bigger rate decays faster.',
    ),
  decay_zero_after_days: z
    .number()
    .positive()
    .nullish()
    .describe(
      'Only with decay_function "linear"; required there and rejected otherwise. Must be greater than 0. The weight reaches 0 at this age in days.',
    ),
  decay_scale_days: z
    .number()
    .positive()
    .nullish()
    .describe(
      'Only with decay_function "gaussian"; required there and rejected otherwise. Must be greater than 0. The weight is about 0.37 at this age in days.',
    ),
});
export type AddMemoryInput = z.infer<typeof AddMemoryInput>;

export const SearchMemoriesInput = z.object({
  query: z.string().min(1).describe('Natural language search query'),
  actor_id: z.string().nullish().describe('Identity of WHO is asking (speaker_actor_id) — used only for pronoun resolution and audit, NEVER to filter results. It does NOT restrict search to that actor. Omit to search with no requester identity (results are scoped only by the selected app plus any filters you pass); it does NOT default to your configured identity. null or empty are treated as omitted; not a UUID.'),
  actor_type: z
    .enum(['user', 'agent', 'system'])
    .nullish()
    .describe('Optional. Ignored by search (search does not filter by actor). Kept for parity with add().'),
  actor_name: z
    .string()
    .max(255)
    .nullish()
    .describe('Display name of the requester, used to derive speaker_actor_id (same slug as add) for pronoun resolution — NOT a filter. Setting it does NOT restrict results to that person. To restrict which memories are searched, use conversation_id or participant_ids. Max 255 chars.'),
  participant_ids: z
    .array(z.string())
    .nullish()
    .describe(
      'Search across conversations where ALL listed actors participated (AND semantics). One ID selects every conversation that actor took part in. Duplicate IDs are ignored; null or an empty list means no participant filter. Cannot be combined with conversation_id: the server rejects a search that sets both.',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .nullish()
    .describe('Number of results; must not exceed the server top_n_max (default 20). Omit to use the app top_n.'),
  graph_depth: z
    .number()
    .int()
    .min(1)
    .max(5)
    .nullish()
    .describe('Graph traversal depth (1-5). Omit to use the system default.'),
  conversation_id: z.string().nullish().describe('Filter to a specific conversation'),
  source_type: z
    .enum(['conversation', 'document', 'api'])
    .nullish()
    .describe('Filter by origin of the memory: "conversation", "document", or "api".'),
  from_time: z
    .string()
    .nullish()
    .describe('Instant (RFC 3339, UTC, suffix Z, whole seconds, example "2024-01-01T00:00:00Z") starting a Time filter: returns memories whose Validity window overlaps [from_time, infinity). Can be used alone (open-ended). Cannot be combined with valid_at. A fraction of a second is truncated; any other form returns INVALID_INSTANT.'),
  to_time: z
    .string()
    .nullish()
    .describe('Instant (same form as from_time, example "2024-12-31T23:59:59Z") ending a Time filter (inclusive): returns memories whose Validity window overlaps (-infinity, to_time]. Can be used alone (open-ended). Cannot be combined with valid_at. A fraction of a second is truncated; any other form returns INVALID_INSTANT.'),
  valid_at: z
    .string()
    .nullish()
    .describe('Instant (same form as from_time, example "2024-06-01T12:00:00Z") used as the Reference time: returns memories whose Validity window covers this Instant. Cannot be combined with from_time or to_time. A fraction of a second is truncated; any other form returns INVALID_INSTANT.'),
  metadata_filter: z
    .record(z.unknown())
    .nullish()
    .describe(
      'MongoDB-style operator DSL to filter by memory metadata. ' +
        'Simple equality: {"department": "engineering"}. ' +
        'Range: {"level": {"$gte": 4}}. ' +
        'Logical: {"$and": [{"department": "eng"}, {"level": {"$gt": 3}}]}. ' +
        'Operators: $eq $ne $gt $gte $lt $lte $in $nin $contains $and $or $not "*". ' +
        'Values must be string or number. Note: $contains may return fewer results than limit.',
    ),
});
export type SearchMemoriesInput = z.infer<typeof SearchMemoriesInput>;

export const GetMemoryInput = z.object({
  memory_id: z.string().min(1).describe('The memory ID to retrieve'),
});
export type GetMemoryInput = z.infer<typeof GetMemoryInput>;

export const DeleteMemoryInput = z.object({
  memory_id: z.string().min(1).describe('The memory ID to delete'),
});
export type DeleteMemoryInput = z.infer<typeof DeleteMemoryInput>;

export const SelectAppInput = z.object({
  app_id: z.string().min(1).describe('The smritea app ID to use for this project'),
  app_name: z.string().optional().describe('Optional display name for the app'),
});
export type SelectAppInput = z.infer<typeof SelectAppInput>;
