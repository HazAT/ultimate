import { createHash } from "node:crypto";
import {
  getInitialSystemMessage,
  renderSystemMessageUpdate,
  type AssistantMessage,
  type ImageContent,
  type Message,
  type Model,
  type SimpleStreamOptions,
  type SystemMessage,
  type TextContent,
  type Tool,
  type ToolResultMessage,
} from "@earendil-works/pi-roam/v1/worker";
import { supportsAdaptiveThinking, supportsDisabledThinking } from "./model-catalog.ts";
import { isVisibleAnswer, type NativeContentBlock, type NativeFrame, type NativeMessage } from "./native-types.ts";

export const TOOL_PREFIX = "mcp__pi__";
export const NATIVE_REPLAY_DIAGNOSTIC = "claude-code.native-assistant.v1";
export const NATIVE_TOOL_CHANGES_BETA = "inline-tools-2026-09-15";

const DEFERRED_TOOL_PLACEHOLDER = {
  name: "__pi_deferred_placeholder__",
  description: "Reserved placeholder. Never available. Never call this.",
  input_schema: { type: "object", properties: {}, required: [] },
  defer_loading: true,
};

export interface NativeSystemInjection {
  /** Insert immediately before this zero-based assistant message, or at the request tail. */
  beforeAssistant: number | null;
  content: Array<Record<string, unknown>>;
}

export interface NativeTranscriptPlan {
  requestTools: Array<Record<string, unknown>>;
  systemInjections: NativeSystemInjection[];
}

interface ReplayCarrier {
  version: 1;
  message: NativeMessage;
  projection: AssistantProjection;
  initialSystemMessages?: unknown[];
}

interface AssistantProjection {
  text: string;
  toolCalls: Array<{ id: string; name: string; input: Record<string, unknown> }>;
}

function sanitizeSurrogates(text: string): string {
  return text.replace(/[\uD800-\uDFFF]/gu, "\uFFFD");
}

function nativeToolUseId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
}

/**
 * Like pi-ai's transformMessages: skip aborted or errored assistant turns and
 * their results, and answer any tool call left without a result.
 */
function pairToolCalls(messages: Message[]): Message[] {
  const output: Message[] = [];
  const pending = new Map<string, string>();
  const close = () => {
    for (const [id, name] of pending) {
      output.push({
        role: "toolResult",
        toolCallId: id,
        toolName: name,
        content: [{ type: "text", text: "No result provided" }],
        isError: true,
        timestamp: Date.now(),
      });
    }
    pending.clear();
  };
  for (const message of messages) {
    if (message.role === "toolResult") {
      if (pending.delete(message.toolCallId)) output.push(message);
      continue;
    }
    if (message.role !== "system") close();
    if (message.role === "assistant") {
      if (message.stopReason === "error" || message.stopReason === "aborted") continue;
      for (const block of message.content) if (block.type === "toolCall") pending.set(block.id, block.name);
    }
    output.push(message);
  }
  close();
  return output;
}

// Use the same short name in the inventory and replay, independent of tool order.
function wireToolName(name: string): string {
  if (/^[A-Za-z0-9_-]{1,50}$/u.test(name)) return name;
  const digest = createHash("sha256").update(name).digest("hex").slice(0, 8);
  return `${name.replace(/[^A-Za-z0-9_-]/gu, "_").slice(0, 41)}_${digest}`;
}

export function prepareMessages(messages: Message[], model: Model<any>): Message[] {
  const toolCallIds = new Map<string, string>();
  // Some providers count their calls anew in each answer. Claude Code drops a call whose ID the history had before.
  const taken = new Set<string>();
  const take = (message: AssistantMessage) => {
    for (const block of message.content) if (block.type === "toolCall") taken.add(block.id);
    return message;
  };
  return pairToolCalls(messages).map((message) => {
    if (message.role === "toolResult") {
      const id = toolCallIds.get(message.toolCallId);
      return id && id !== message.toolCallId ? { ...message, toolCallId: id } : message;
    }
    if (message.role !== "assistant") return message;
    toolCallIds.clear();
    if (message.provider === model.provider && message.api === model.api && message.model === model.id) {
      return take(message);
    }
    // Reserve original IDs first so a normalized call cannot take a later
    // sibling's valid ID. Result order need not match call order.
    const used = new Set(message.content.flatMap((block) => (block.type === "toolCall" ? [block.id] : [])));
    let suffix = 0;
    function distinctToolUseId(raw: string): string {
      const mapped = toolCallIds.get(raw);
      if (mapped !== undefined) return mapped;
      const base = nativeToolUseId(raw);
      let id = base;
      while (taken.has(id) || (id !== raw && used.has(id))) {
        const tail = `_${++suffix}`;
        id = base.slice(0, 64 - tail.length) + tail;
      }
      used.add(id);
      toolCallIds.set(raw, id);
      return id;
    }
    return take({
      ...message,
      diagnostics: message.diagnostics?.filter((item) => item.type !== NATIVE_REPLAY_DIAGNOSTIC),
      content: message.content.flatMap((block): AssistantMessage["content"] => {
        // Like pi-ai, drop thinking from other models: signatures only validate
        // for their own model, and replaying it as text reads as visible reply.
        if (block.type === "thinking") return [];
        if (block.type === "text") return [{ type: "text", text: block.text }];
        const id = distinctToolUseId(block.id);
        const { thoughtSignature, ...toolCall } = block;
        return [{ ...toolCall, id }];
      }),
    });
  });
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function assistantProjection(message: AssistantMessage): AssistantProjection {
  const text = message.content
    .filter((block): block is TextContent => block.type === "text")
    .map((block) => block.text)
    .join("")
    .trim();
  const toolCalls = message.content
    .filter((block) => block.type === "toolCall")
    .map((block) => ({ id: block.id, name: block.name, input: clone(block.arguments) as Record<string, unknown> }));
  return { text, toolCalls };
}

function isReplayCarrier(value: unknown): value is ReplayCarrier {
  if (!value || typeof value !== "object") return false;
  const carrier = value as Partial<ReplayCarrier>;
  return carrier.version === 1 && !!carrier.message && !!carrier.projection;
}

function replayCarrier(message: AssistantMessage): ReplayCarrier | undefined {
  const diagnostic = message.diagnostics?.find((item) => item.type === NATIVE_REPLAY_DIAGNOSTIC);
  const candidate = diagnostic?.details?.carrier;
  return isReplayCarrier(candidate) ? candidate : undefined;
}

export function getInitialSystemMessages(messages: Message[]): unknown[] | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role !== "assistant") continue;
    const value = replayCarrier(message)?.initialSystemMessages;
    if (value) return clone(value);
  }
  return undefined;
}

function projectionsEqual(left: AssistantProjection, right: AssistantProjection): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function imageBlock(block: ImageContent): Record<string, unknown> {
  return {
    type: "image",
    source: { type: "base64", media_type: block.mimeType, data: block.data },
  };
}

function userContent(content: string | (TextContent | ImageContent)[]): unknown[] {
  // Claude Code drops blank text blocks from user messages, so one kept here
  // would have no counterpart in its request.
  if (typeof content === "string") return content.trim() ? [{ type: "text", text: sanitizeSurrogates(content) }] : [];
  return content
    .filter((block) => block.type !== "text" || block.text.trim())
    .map((block) =>
      block.type === "text" ? { type: "text", text: sanitizeSurrogates(block.text) } : imageBlock(block),
    );
}

function toolResultContent(message: ToolResultMessage): string | unknown[] {
  const hasImages = message.content.some((block) => block.type === "image");
  // Claude Code flattens an error tool result to one text string and drops its
  // images, so Pi's blocks would no longer line up with the request it sends.
  if (!hasImages || message.isError) {
    return sanitizeSurrogates(
      message.content
        .filter((block): block is TextContent => block.type === "text")
        .map((block) => block.text)
        .join("\n"),
    );
  }
  return message.content.map((block) =>
    block.type === "text" ? { type: "text", text: sanitizeSurrogates(block.text) } : imageBlock(block),
  );
}

function canonicalAssistantContent(message: AssistantMessage): NativeContentBlock[] {
  const blocks: NativeContentBlock[] = [];
  for (const block of message.content) {
    if (block.type === "text" && block.text.trim()) {
      blocks.push({ type: "text", text: sanitizeSurrogates(block.text) });
    } else if (block.type === "thinking" && block.thinking.trim() && block.thinkingSignature) {
      if (block.redacted) {
        blocks.push({ type: "redacted_thinking", data: block.thinkingSignature });
      } else {
        blocks.push({
          type: "thinking",
          thinking: sanitizeSurrogates(block.thinking),
          signature: block.thinkingSignature,
        });
      }
    } else if (block.type === "toolCall") {
      blocks.push({
        type: "tool_use",
        id: block.id,
        name: `${TOOL_PREFIX}${wireToolName(block.name)}`,
        input: clone(block.arguments) as Record<string, unknown>,
      });
    }
  }
  return blocks;
}

/**
 * Claude Code leaves an answer that shows nothing (only thinking, blank text or its own placeholder) out of a replayed
 * history and joins the user messages around it, so Pi's history must too. Which ones it leaves out depends on its
 * version; one that Pi never sends lines up with each.
 */
function assistantContent(message: AssistantMessage): NativeContentBlock[] {
  const blocks = nativeAssistantContent(message);
  return isVisibleAnswer(blocks) ? blocks : [];
}

function nativeAssistantContent(message: AssistantMessage): NativeContentBlock[] {
  const carrier = replayCarrier(message);
  if (carrier && projectionsEqual(assistantProjection(message), carrier.projection)) {
    return clone(carrier.message.content);
  }

  // A changed projection must not restore stale signed thinking. For messages
  // produced by this provider without a carrier (for example an old session),
  // canonical signed blocks are still the best available replay.
  if (carrier) {
    return canonicalAssistantContent({
      ...message,
      content: message.content.filter((block) => block.type !== "thinking"),
    });
  }
  return canonicalAssistantContent(message);
}

export function prepareFrames(messages: Message[]): NativeFrame[] {
  const frames: NativeFrame[] = [];

  for (const message of messages) {
    if (message.role === "system") continue;

    let role: "user" | "assistant";
    let blocks: unknown[];
    let model: string | undefined;

    if (message.role === "user") {
      role = "user";
      blocks = userContent(message.content);
    } else if (message.role === "assistant") {
      role = "assistant";
      blocks = assistantContent(message);
      // Claude Code strips signed thinking from replayed turns whose model it can't confirm.
      // Prefer the model that answered: aliases like "default" can't be confirmed and may move.
      model = message.responseModel ?? message.model;
    } else {
      role = "user";
      blocks = [
        {
          type: "tool_result",
          tool_use_id: message.toolCallId,
          content: toolResultContent(message),
          is_error: message.isError,
        },
      ];
    }

    if (blocks.length === 0) continue;
    const previous = frames.at(-1);
    if (role === "user" && previous?.type === "user") {
      previous.message.content.push(...blocks);
    } else {
      frames.push({ type: role, message: { role, content: blocks, ...(model && { model }) } });
    }
  }

  const final = frames.at(-1);
  if (!final || final.type !== "user" || final.message.content.length === 0) {
    throw new Error("Claude Code history must end in a non-empty user or tool-result message");
  }

  for (let index = 0; index < frames.length - 1; index++) {
    if (frames[index]?.type === "user") frames[index]!.shouldQuery = false;
  }
  return frames;
}

function withoutNullVariant(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(withoutNullVariant);
  if (!schema || typeof schema !== "object") return schema;

  const input = schema as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) output[key] = withoutNullVariant(value);

  if (Array.isArray(output.type) && output.type.includes("null")) {
    const remaining = output.type.filter((value) => value !== "null");
    output.type = remaining.length === 1 ? remaining[0] : remaining;
  }

  if (Array.isArray(output.anyOf)) {
    const nonNull = output.anyOf.filter(
      (branch) => !(branch && typeof branch === "object" && (branch as Record<string, unknown>).type === "null"),
    );
    if (nonNull.length === 1 && nonNull.length !== output.anyOf.length) {
      const replacement = nonNull[0];
      delete output.anyOf;
      if (replacement && typeof replacement === "object") Object.assign(output, replacement);
    }
  }
  return output;
}

export function normalizeInputSchema(schema: unknown): Record<string, unknown> {
  const normalized = withoutNullVariant(schema) as Record<string, unknown>;
  for (const key of ["oneOf", "allOf", "anyOf"]) delete normalized[key];
  if (!normalized.type) normalized.type = "object";
  if (normalized.type === "object" && (!normalized.properties || typeof normalized.properties !== "object")) {
    normalized.properties = {};
  }
  return normalized;
}

export interface ToolManifestEntry {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export function prepareTools(tools: Tool[]): {
  manifest: ToolManifestEntry[];
  nativeTools: Array<Record<string, unknown>>;
  /** Claude Code wire name (without `TOOL_PREFIX`) to the Pi tool name. */
  piNames: Map<string, string>;
} {
  const piNames = new Map<string, string>();
  const manifest: ToolManifestEntry[] = [];
  const nativeTools: Array<Record<string, unknown>> = [];

  for (const tool of tools) {
    const wireName = wireToolName(tool.name);
    if (piNames.has(wireName)) throw new Error(`Duplicate Claude Code tool name: ${wireName}`);
    piNames.set(wireName, tool.name);
    const schema = normalizeInputSchema(tool.parameters);
    manifest.push({ name: wireName, description: tool.description, inputSchema: schema });
    nativeTools.push({
      name: `${TOOL_PREFIX}${wireName}`,
      description: tool.description,
      input_schema: schema,
    });
  }
  return { manifest, nativeTools, piNames };
}

function nativeSystemBlocks(message: SystemMessage): Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = [];
  const text = renderSystemMessageUpdate(message);
  if (text) blocks.push({ type: "text", text: sanitizeSurrogates(text) });
  // A tool comes with its definition: one under a name already there replaces it, and needs no removal.
  const added = message.toolsAdded ?? [];
  const redefined = new Set(added.map((tool) => tool.name));
  for (const tool of message.toolsRemoved ?? []) {
    if (redefined.has(tool.name)) continue;
    blocks.push({
      type: "tool_removal",
      tool: { type: "tool_reference", name: `${TOOL_PREFIX}${wireToolName(tool.name)}` },
    });
  }
  for (const definition of prepareTools(added).nativeTools) {
    blocks.push({ type: "tool_addition", tool: { type: "tool_definition", definition } });
  }
  return blocks;
}

/**
 * Build Anthropic's cache-preserving native representation of transcript tool changes.
 * The request's tool list holds the initial tools and the placeholder and never changes; later tools, redefinitions
 * included, arrive at their message. The placeholder keeps deferred-tool prompt scaffolding stable from the start.
 */
export function prepareNativeTranscript(
  messages: Message[],
  supported: boolean,
): NativeTranscriptPlan | undefined {
  const initial = getInitialSystemMessage(messages);
  const initialTools = initial?.toolsAdded ?? [];
  if (!supported || initialTools.length === 0) return undefined;

  const initialNative = prepareTools(initialTools).nativeTools;
  initialNative.at(-1)!.cache_control = { type: "ephemeral", ttl: "1h" };

  const systemInjections: NativeSystemInjection[] = [];
  let pending: Array<Array<Record<string, unknown>>> = [];
  let assistantOrdinal = 0;
  const flush = (beforeAssistant: number | null) => {
    for (const content of pending) systemInjections.push({ beforeAssistant, content });
    pending = [];
  };

  for (let index = 1; index < messages.length; index++) {
    const message = messages[index]!;
    if (message.role === "system") {
      const blocks = nativeSystemBlocks(message);
      if (blocks.length) pending.push(blocks);
    } else if (message.role === "assistant" && assistantContent(message).length > 0) {
      flush(assistantOrdinal);
      assistantOrdinal += 1;
    }
  }
  flush(null);

  return {
    requestTools: [...initialNative, structuredClone(DEFERRED_TOOL_PLACEHOLDER)],
    systemInjections,
  };
}

export function buildExtraBody(
  modelId: string,
  nativeTools: Array<Record<string, unknown>>,
  options?: SimpleStreamOptions,
): Record<string, unknown> {
  const body: Record<string, unknown> = { tools: nativeTools };
  if (options?.maxTokens !== undefined) body.max_tokens = options.maxTokens;

  if (options?.reasoning) {
    if (supportsAdaptiveThinking(modelId)) body.thinking = { type: "adaptive", display: "summarized" };
    body.output_config = {
      effort: options.reasoning === "minimal" ? "low" : options.reasoning,
    };
  } else if (!supportsDisabledThinking(modelId)) {
    // Models such as Opus 5.5 reject `disabled`; use the lowest adaptive effort instead.
    body.thinking = { type: "adaptive" };
    body.output_config = { effort: "low" };
  } else {
    body.thinking = { type: "disabled" };
    // Native clear-thinking edits are invalid when thinking is disabled.
    body.context_management = { edits: [] };
  }
  return body;
}

export function makeReplayDiagnostic(
  message: NativeMessage,
  output: AssistantMessage,
  initialSystemMessages?: unknown[],
) {
  return {
    type: NATIVE_REPLAY_DIAGNOSTIC,
    timestamp: Date.now(),
    details: {
      carrier: {
        version: 1,
        message: clone(message),
        projection: assistantProjection(output),
        ...(initialSystemMessages ? { initialSystemMessages: clone(initialSystemMessages) } : {}),
      },
    },
  };
}
