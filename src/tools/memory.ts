import { SmriteaClient, SmriteaError, SmriteaTooManyRequestsError, SmriteaUnauthorizedError, SmriteaPaymentRequiredError, SmriteaBadRequestError, SmriteaNotFoundError } from 'smritea-sdk';
import type { Decay, IngestionJobHandle, Memory, SearchResult } from 'smritea-sdk';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { AddMemoryInput, SearchMemoriesInput, GetMemoryInput, DeleteMemoryInput } from '../types.js';
import type { ResolvedConfig } from '../config.js';

/** Treats null, undefined, and empty/whitespace-only strings as "not provided". Preserves 0 and false. */
function blank<T>(v: T | null | undefined): T | undefined {
  if (v === null || v === undefined) return undefined;
  if (typeof v === 'string' && v.trim().length === 0) return undefined;
  return v;
}

/**
 * Normalises a display name into a stable actor_id slug so the SAME person maps to the SAME id on
 * every add and search: "Harry Potter" -> "harry-potter". Returns undefined if nothing usable remains.
 */
function normalizeActorId(name: string): string | undefined {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug : undefined;
}

/**
 * Resolves the actor id for a memory op from (possibly null/empty) input plus config defaults:
 * explicit actor_id wins; else a non-user actor_name is slugified; else it is the first-person
 * user, so the configured email (used as the User ID) applies.
 */
function resolveActorId(
  inputActorId: string | null | undefined,
  inputActorName: string | null | undefined,
  config: ResolvedConfig,
): string | undefined {
  const explicit = blank(inputActorId);
  if (explicit !== undefined) return explicit;
  const name = blank(inputActorName);
  if (name !== undefined) return normalizeActorId(name) ?? config.firstPersonEmail;
  return config.firstPersonEmail;
}

/**
 * Resolves speakerActorId for SEARCH from caller input only — never defaults to
 * the configured identity. Search must be a faithful pass-through: if the caller
 * supplies no actor, no speakerActorId is sent, so results are scoped only by the
 * selected app (and any explicit filters). Unlike resolveActorId (used on add),
 * this returns undefined instead of falling back to the user's email.
 */
function resolveSpeakerActorId(
  inputActorId: string | null | undefined,
  inputActorName: string | null | undefined,
): string | undefined {
  const explicit = blank(inputActorId);
  if (explicit !== undefined) return explicit;
  const name = blank(inputActorName);
  if (name !== undefined) return normalizeActorId(name);
  return undefined;
}

export function formatMemory(memory: Memory): string {
  return JSON.stringify(memory, null, 2);
}

/** Formats the handle of an accepted create call; the call returns no memories, only the job. */
export function formatIngestionHandle(handle: IngestionJobHandle): string {
  return `Ingestion job ${handle.jobId} ${handle.status}: memories are created asynchronously and are not returned by this call.`;
}

export function formatSearchResult(result: SearchResult): string {
  return JSON.stringify({ score: result.score, memory: result.memory }, null, 2);
}

export function formatError(err: unknown): string {
  if (err instanceof SmriteaUnauthorizedError) {
    return 'Authentication failed. Run `smritea-mcp login` to re-authenticate.';
  }
  if (err instanceof SmriteaPaymentRequiredError) {
    return 'This app has no credits remaining. Contact your Organization admin to add credits.';
  }
  if (err instanceof SmriteaTooManyRequestsError) {
    const suffix = err.retryAfter !== undefined ? ` (retry after ${err.retryAfter}s)` : '';
    return `Rate limit exceeded.${suffix} Wait a moment and try again.`;
  }
  if (err instanceof SmriteaNotFoundError) {
    return `Not found: ${err.message}`;
  }
  if (err instanceof SmriteaBadRequestError) {
    return `Invalid request: ${err.message}`;
  }
  if (err instanceof SmriteaError) {
    return `Server error: ${err.message}. Try again in a moment.`;
  }
  return String(err);
}

/** The decay fields of the add_memory input, as the handler reads them. */
type DecayInput = Pick<
  AddMemoryInput,
  'decay_function' | 'decay_rate_per_day' | 'decay_zero_after_days' | 'decay_scale_days'
>;

const DECAY_PARAMETERS = ['decay_rate_per_day', 'decay_zero_after_days', 'decay_scale_days'] as const;
type DecayParameterName = (typeof DECAY_PARAMETERS)[number];

/** The one parameter that each decay function takes. The "none" function takes no parameter. */
const OWN_DECAY_PARAMETER: Record<Exclude<NonNullable<DecayInput['decay_function']>, 'none'>, DecayParameterName> = {
  exponential: 'decay_rate_per_day',
  linear: 'decay_zero_after_days',
  gaussian: 'decay_scale_days',
};

/**
 * Builds the SDK Decay from the flat add_memory inputs. Returns undefined when no decay function is
 * given, or when the function's own parameter is missing; findDecayError rejects that case first.
 */
export function buildDecay(input: DecayInput): Decay | undefined {
  const decayFunction = blank(input.decay_function);
  switch (decayFunction) {
    case undefined:
      return undefined;
    case 'none':
      return { function: 'none' };
    case 'exponential': {
      const ratePerDay = blank(input.decay_rate_per_day);
      return ratePerDay === undefined ? undefined : { function: 'exponential', ratePerDay };
    }
    case 'linear': {
      const zeroAfterDays = blank(input.decay_zero_after_days);
      return zeroAfterDays === undefined ? undefined : { function: 'linear', zeroAfterDays };
    }
    case 'gaussian': {
      const scaleDays = blank(input.decay_scale_days);
      return scaleDays === undefined ? undefined : { function: 'gaussian', scaleDays };
    }
  }
}

/**
 * Checks that exactly the parameter belonging to the decay function is set, and that it is greater
 * than 0. Returns a message for the first violation, or undefined when the combination is valid.
 */
export function findDecayError(input: DecayInput): string | undefined {
  const decayFunction = blank(input.decay_function);
  const setParameters = DECAY_PARAMETERS.filter((name) => blank(input[name]) !== undefined);
  if (decayFunction === undefined) {
    return setParameters.length === 0 ? undefined : `${setParameters.join(', ')} requires decay_function`;
  }
  if (decayFunction === 'none') {
    return setParameters.length === 0
      ? undefined
      : `decay_function "none" takes no parameter; remove ${setParameters.join(', ')}`;
  }
  const ownParameter = OWN_DECAY_PARAMETER[decayFunction];
  const foreignParameters = setParameters.filter((name) => name !== ownParameter);
  if (foreignParameters.length > 0) {
    return `decay_function "${decayFunction}" takes only ${ownParameter}; remove ${foreignParameters.join(', ')}`;
  }
  const value = blank(input[ownParameter]);
  if (value === undefined) {
    return `decay_function "${decayFunction}" requires ${ownParameter}`;
  }
  if (!Number.isFinite(value) || value <= 0) {
    return `${ownParameter} must be greater than 0`;
  }
  return undefined;
}

export async function handleAddMemory(
  client: SmriteaClient,
  input: AddMemoryInput,
  config: ResolvedConfig,
): Promise<CallToolResult> {
  const decayError = findDecayError(input);
  if (decayError !== undefined) {
    return { isError: true, content: [{ type: 'text', text: `Invalid request: ${decayError}` }] };
  }
  try {
    const actorId = resolveActorId(input.actor_id, input.actor_name, config);
    if (actorId === undefined) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Identity is not configured. Run `smritea-mcp login`, or pass actor_id or actor_name.' }],
      };
    }
    const actorType = blank(input.actor_type) ?? 'user';
    const actorName = blank(input.actor_name) ?? config.actorName;
    const projectName = config.projectName;
    const importance = blank(input.importance);
    const decay = buildDecay(input);
    const inputMetadata = blank(input.metadata);
    // The tool saves one conversation message, so the actor fields live on the message.
    const result = await client.addConversation([{
      actorId,
      actorType,
      actorName,
      content: input.content,
      eventOccurredAt: blank(input.event_occurred_at),
    }], {
      documentIdentifier: blank(input.document_identifier),
      metadata: projectName !== undefined && projectName.trim().length > 0 ? { ...inputMetadata, project_name: projectName } : inputMetadata,
      relativeStanding: importance !== undefined || decay !== undefined ? { importance, decay } : undefined,
    });
    return {
      content: [{ type: 'text', text: formatIngestionHandle(result) }],
    };
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: formatError(err) }] };
  }
}

export async function handleSearchMemories(
  client: SmriteaClient,
  input: SearchMemoriesInput,
): Promise<CallToolResult> {
  try {
    // Faithful pass-through: the MCP must NEVER inject a scope the caller did not
    // ask for. Only the selected app (app_id, set on the client) is implicit.
    //  - speakerActorId: identity of who is asking (pronoun resolution / audit),
    //    NEVER a filter, and set ONLY when the caller passes actor_id/actor_name.
    //    It does not default to the configured user.
    //  - scope carries only the document filters (documentId, sourceType).
    //  - No project_name is injected into metadata_filter; the caller's
    //    metadata_filter is sent verbatim.
    const speakerActorId = resolveSpeakerActorId(input.actor_id, input.actor_name);
    const results = await client.search(input.query, {
      speakerActorId,
      scope: {
        documentId: blank(input.document_id),
        sourceType: blank(input.source_type),
      },
      limit: blank(input.limit),
      graphDepth: blank(input.graph_depth),
      fromTime: blank(input.from_time),
      toTime: blank(input.to_time),
      validAt: blank(input.valid_at),
      metadataFilter: blank(input.metadata_filter),
    });

    if (results.length === 0) {
      return {
        content: [{ type: 'text', text: 'No memories found.' }],
      };
    }

    const formatted = JSON.stringify(
      results.map((r) => ({ score: r.score, memory: r.memory })),
      null,
      2,
    );
    return {
      content: [{ type: 'text', text: formatted }],
    };
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: formatError(err) }] };
  }
}

export async function handleGetMemory(
  client: SmriteaClient,
  input: GetMemoryInput,
): Promise<CallToolResult> {
  try {
    const memory = await client.get(input.memory_id);
    return {
      content: [{ type: 'text', text: formatMemory(memory) }],
    };
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: formatError(err) }] };
  }
}

export async function handleDeleteMemory(
  client: SmriteaClient,
  input: DeleteMemoryInput,
): Promise<CallToolResult> {
  try {
    await client.delete(input.memory_id);
    return {
      content: [{ type: 'text', text: `Memory ${input.memory_id} deleted.` }],
    };
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: formatError(err) }] };
  }
}
