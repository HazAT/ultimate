import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { constants as fsConstants, existsSync } from "node:fs";
import { access, rm, writeFile } from "node:fs/promises";
import { delimiter, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { spawn, type ChildProcess } from "node:child_process";
import { INERT_MCP } from "./inert-mcp.ts";
import { emptyFolder, runFolder } from "../folders.ts";
import { TurnRelay } from "./turn-relay.ts";
import { usageCreditsAllowed, usageCreditsChargeError, type RateLimitInfo } from "./billing.ts";
import { envFlagEnabled } from "./env.ts";
import type { DiscoveredClaudeModel } from "./model-catalog.ts";
import {
  isVisibleAnswer,
  type AnthropicStreamEvent,
  type NativeFrame,
  type NativeMessage,
  type NativeOutputEvent,
  type NativeResult,
  type NativeUsage,
} from "./native-types.ts";
import type { NativeSystemInjection, ToolManifestEntry } from "./transcript.ts";

export const INSTALL_HINT =
  "Claude Code is not installed. Install it with `npm install -g @anthropic-ai/claude-code` " +
  "or set PI_CLAUDE_CODE_COMMAND to the executable.";
export const LOGIN_HINT = "Claude Code is installed but not logged in. Run `claude auth login` and try again.";
/** For a failure that comes again with each try, as the history stays the same. */
const STUCK_HINT =
  "Trying again won't help: update the claude command on this machine (`claude update`), or choose another model.";
/** Optional PowerShell host used to launch a configured `.ps1` Claude Code command. */
export const POWERSHELL_ENV = "PI_CLAUDE_CODE_POWERSHELL";

export interface ClaudeStatus {
  available: boolean;
  loggedIn: boolean;
  /** True when Claude Code reports a Claude Pro/Max-style subscription login. */
  subscription: boolean;
  authMethod?: string;
  plan?: string;
  detail?: string;
  command?: string;
  /**
   * Set when `claude auth status` could not be spawned, exited without a JSON
   * payload, or returned unparsable JSON. A genuine logout leaves this unset.
   */
  diagnostic?: boolean;
}

export interface RunClaudeInput {
  model: string;
  /** Working directory exposed to Claude and used for Pi tool paths. */
  cwd?: string;
  frames: NativeFrame[];
  systemPrompt: string;
  manifest: ToolManifestEntry[];
  extraBody: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;
  env?: Record<string, string | undefined>;
  upstreamUrl?: string;
  /** Native system messages Claude Code injected immediately after that user message. */
  initialSystemMessages?: unknown[];
  /** Pi system/tool deltas to restore at their historical assistant boundaries. */
  nativeSystemInjections?: NativeSystemInjection[];
  /** Beta features appended to Claude Code's own request header by the turn relay. */
  betas?: string[];
  onEvent?: (event: AnthropicStreamEvent) => void;
  /** Each reading of the plan's limits as it comes, also in a turn that fails. */
  onRateLimit?: (info: RateLimitInfo) => void;
  /** Pi session whose linear continuation may reuse a warm Claude process. */
  sessionId?: string;
}

export interface RunClaudeOutput {
  message: NativeMessage;
  result: NativeResult;
  usage: NativeUsage;
  exitCode: number;
  relay: {
    upstreamRequests: number;
    blockedRequests: number;
    requestId?: string;
    /** Why the request's messages were built from Pi's history alone: Claude Code's own didn't line up with it. */
    rebuilt?: string;
  };
  initialSystemMessages?: unknown[];
  /** Latest plan-limit status Claude Code reported for this turn. */
  rateLimit?: RateLimitInfo;
}

function configuredCommand(env: Record<string, string | undefined>): string {
  return envValue(env, "PI_CLAUDE_CODE_COMMAND") || "claude";
}

/**
 * Read an environment entry. Windows environment blocks are case-insensitive
 * (`Path`, not `PATH`), and copying `process.env` into a plain object loses
 * Node's case-insensitive proxy, so look the name up case-insensitively there.
 */
function envValue(env: Record<string, string | undefined>, name: string): string | undefined {
  const direct = env[name];
  if (direct !== undefined) return direct;
  if (process.platform !== "win32") return undefined;
  const key = Object.keys(env).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : env[key];
}

async function executable(path: string): Promise<boolean> {
  try {
    await access(path, process.platform === "win32" ? fsConstants.F_OK : fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Candidate paths for a command name, in the order Windows would resolve them. */
function commandCandidates(command: string, env: Record<string, string | undefined>): string[] {
  if (isAbsolute(command) || command.includes("/") || command.includes("\\")) return [resolve(command)];

  const extensions =
    process.platform === "win32"
      ? (envValue(env, "PATHEXT") || ".COM;.EXE;.BAT;.CMD").split(";").flatMap((suffix) => [suffix, suffix.toLowerCase()])
      : [""];
  const candidates: string[] = [];
  for (const directory of (envValue(env, "PATH") || "").split(delimiter)) {
    if (!directory) continue;
    for (const suffix of extensions) {
      candidates.push(join(directory, process.platform === "win32" && extname(command) ? command : command + suffix));
    }
  }
  return candidates;
}

export async function resolveClaudeExecutable(
  env: Record<string, string | undefined> = process.env,
): Promise<string | undefined> {
  for (const candidate of commandCandidates(configuredCommand(env), env)) {
    if (await executable(candidate)) return candidate;
  }
  return undefined;
}

/**
 * PowerShell host for a configured `.ps1` command. Noninteractive and
 * deterministic: an explicit override wins, then PowerShell 7 (`pwsh`) because
 * its native argument forwarding preserves embedded quotes, then the Windows
 * PowerShell that ships with every supported Windows release.
 */
function resolvePowerShell(env: Record<string, string | undefined>): string {
  const configured = envValue(env, POWERSHELL_ENV)?.trim();
  if (configured) return configured;
  for (const command of ["pwsh", "powershell"]) {
    const candidate = commandCandidates(command, env).find((path) => existsSync(path));
    if (candidate) return candidate;
  }
  return "powershell.exe";
}

function claudeEnvironment(env: Record<string, string | undefined>): Record<string, string> {
  const output: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    // Windows environment names are case-insensitive, so strip every spelling.
    const apiKey = process.platform === "win32" ? key.toUpperCase() === "ANTHROPIC_API_KEY" : key === "ANTHROPIC_API_KEY";
    if (!apiKey) output[key] = value;
  }
  const configDir = envValue(output, "PI_CLAUDE_CODE_CONFIG_DIR");
  if (configDir) output.CLAUDE_CONFIG_DIR = configDir;
  return output;
}

/** Run a Claude Code command to completion and capture its output. Exported for tests. */
export async function captureProcess(
  command: string,
  args: string[],
  env: Record<string, string>,
  signal?: AbortSignal,
  timeoutMs = 20_000,
): Promise<{ code: number; stdout: string; stderr: string }> {
  signal?.throwIfAborted();
  const child = spawnCommand(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => (stdout = (stdout + chunk).slice(-1_000_000)));
  child.stderr?.on("data", (chunk: string) => (stderr = (stderr + chunk).slice(-65_536)));

  const abort = () => killProcessTree(child);
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  const closed = once(child, "close").catch(() => {});
  try {
    const code = await childExit(child);
    // Its output may still be on the way; something it started may hold it open for good.
    await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 1_000).unref())]);
    signal?.throwIfAborted();
    return { code, stdout, stderr };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

/** Parse the `claude auth status` payload, tolerating leading non-JSON noise. */
function statusPayload(stdout: string): Record<string, unknown> | undefined {
  const text = stdout.trim();
  if (!text) return undefined;
  const candidates = [text];
  const brace = text.indexOf("{");
  if (brace > 0) candidates.push(text.slice(brace));
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
    } catch {
      // Try the next candidate; a parse failure is reported by the caller.
    }
  }
  return undefined;
}

export async function getClaudeStatus(
  envInput: Record<string, string | undefined> = process.env,
  signal?: AbortSignal,
): Promise<ClaudeStatus> {
  const env = claudeEnvironment(envInput);
  const command = await resolveClaudeExecutable(env);
  if (!command) return { available: false, loggedIn: false, subscription: false, detail: INSTALL_HINT };

  let result: { code: number; stdout: string; stderr: string };
  try {
    result = await captureProcess(command, ["auth", "status"], env, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    const message = error instanceof Error ? error.message : String(error);
    return {
      available: true,
      loggedIn: false,
      subscription: false,
      command,
      diagnostic: true,
      detail: `Claude Code status check failed: ${message}`,
    };
  }

  const payload = statusPayload(result.stdout);
  if (typeof payload?.loggedIn !== "boolean") {
    // A launch or CLI failure must not masquerade as a logged-out account.
    // What the command printed is not told: it can name the account.
    return {
      available: true,
      loggedIn: false,
      subscription: false,
      command,
      diagnostic: true,
      detail: `Claude Code status check failed (exit ${result.code}): it gave no readable answer`,
    };
  }

  // Claude Code reports a logout as JSON with `loggedIn: false`, sometimes with
  // a non-zero exit code. Only a JSON payload is authoritative for login state.
  const loggedIn = payload.loggedIn === true;
  const plan = typeof payload.subscriptionType === "string" ? payload.subscriptionType : undefined;
  return {
    available: true,
    loggedIn,
    subscription: loggedIn && !!plan,
    command,
    authMethod: typeof payload.authMethod === "string" ? payload.authMethod : undefined,
    plan,
    detail: loggedIn ? undefined : LOGIN_HINT,
  };
}

const READY_STATUS_TTL_MS = 60_000;
const readyStatusCache = new Map<string, { command: string; expires: number }>();

/**
 * Resolve a logged-in Claude Code executable. Successful checks are cached
 * briefly because a fresh worker is spawned after every tool call, and an
 * extra `claude auth status` process on each of those turns adds latency.
 */
async function readyClaudeCommand(
  envInput: Record<string, string | undefined>,
  signal?: AbortSignal,
): Promise<string> {
  const env = claudeEnvironment(envInput);
  const key = JSON.stringify([
    configuredCommand(env),
    envValue(env, "PATH"),
    envValue(env, "HOME") ?? envValue(env, "USERPROFILE"),
    env.CLAUDE_CONFIG_DIR,
    envValue(env, POWERSHELL_ENV),
  ]);
  const cached = readyStatusCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.command;

  const status = await getClaudeStatus(env, signal);
  if (!status.available || !status.command) throw new Error(INSTALL_HINT);
  if (!status.loggedIn) {
    readyStatusCache.delete(key);
    throw new Error(status.detail ?? LOGIN_HINT);
  }
  readyStatusCache.set(key, { command: status.command, expires: Date.now() + READY_STATUS_TTL_MS });
  return status.command;
}

function isDiscoveredModel(value: unknown): value is DiscoveredClaudeModel {
  if (!value || typeof value !== "object") return false;
  const model = value as Partial<DiscoveredClaudeModel>;
  return (
    typeof model.value === "string" &&
    typeof model.displayName === "string" &&
    typeof model.description === "string" &&
    (model.resolvedModel === undefined || typeof model.resolvedModel === "string")
  );
}

/** Ask the installed Claude Code process for the account's selectable model catalog. */
export async function discoverClaudeModels(
  envInput: Record<string, string | undefined> = process.env,
  signal?: AbortSignal,
  timeoutMs = 20_000,
): Promise<DiscoveredClaudeModel[]> {
  signal?.throwIfAborted();
  const env = processEnvironment(envInput, {}, "discovery");
  const command = await resolveClaudeExecutable(env);
  if (!command) throw new Error(INSTALL_HINT);

  const args = [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    "default",
    "--tools",
    "",
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--permission-mode",
    "dontAsk",
    "--permission-prompts",
    "none",
    "--no-session-persistence",
    "--mcp-config",
    JSON.stringify({ mcpServers: {} }),
  ];
  const child = spawnCommand(command, args, {
    cwd: await emptyFolder(),
    env,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stderr?.resume();

  const abort = () => killProcessTree(child);
  signal?.addEventListener("abort", abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killProcessTree(child);
  }, timeoutMs);

  const requestId = `pi-models-${Date.now()}`;
  child.stdin?.write(
    `${JSON.stringify({ type: "control_request", request_id: requestId, request: { subtype: "initialize" } })}\n`,
  );
  child.stdin?.end(
    `${JSON.stringify({
      type: "user",
      message: { role: "user", content: [{ type: "text", text: "model-catalog-probe" }] },
      shouldQuery: false,
    })}\n`,
  );

  let models: DiscoveredClaudeModel[] | undefined;
  try {
    const reader = linesOf(child);
    for await (const line of reader) {
      if (!line.trim()) continue;
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (event.type !== "control_response") continue;
      const envelope = event.response as Record<string, unknown> | undefined;
      if (envelope?.request_id !== requestId || envelope.subtype !== "success") continue;
      const response = envelope.response as Record<string, unknown> | undefined;
      if (Array.isArray(response?.models)) models = response.models.filter(isDiscoveredModel);
    }
    const exitCode = await childExit(child);
    signal?.throwIfAborted();
    if (timedOut) throw new Error("Claude Code model discovery timed out");
    if (exitCode !== 0) throw new Error(`Claude Code model discovery failed (exit ${exitCode})`);
    if (!models?.length) throw new Error("Claude Code returned no selectable models");
    return models;
  } catch (error) {
    if (timedOut) throw new Error("Claude Code model discovery timed out", { cause: error });
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    killProcessTree(child);
  }
}

// cmd.exe reparses the whole `/c` string, so tokens need cmd-level escaping in
// addition to the quoting the receiving program's own command line parser
// (CommandLineToArgvW) expects. The token rules below follow https://qntm.org/cmd.
const CMD_META_CHARS = /([()\][%!^"`<>&|;, *?])/gu;

function escapeCmdCommand(value: string): string {
  return value.replace(CMD_META_CHARS, "^$1");
}

function escapeCmdArgument(value: string): string {
  // Double backslashes that precede a quote, or that would precede the closing
  // quote added below, so the child's parser restores them verbatim.
  const quoted = `"${value.replace(/(?=(\\+?)?)\1"/gu, '$1$1\\"').replace(/(?=(\\+?)?)\1$/u, "$1$1")}"`;
  return quoted.replace(CMD_META_CHARS, "^$1");
}

/** PowerShell single-quoted literal: everything is literal except `'`, which doubles. */
function powershellLiteral(value: string): string {
  return `'${value.replace(/'/gu, "''")}'`;
}

/**
 * Launch a configured `.ps1` Claude Code command through a noninteractive
 * PowerShell. The script text travels as `-EncodedCommand` so the Windows
 * command line parser never sees the scripts' arguments.
 */
function spawnPowerShellScript(
  command: string,
  args: string[],
  options: Parameters<typeof spawn>[2],
): ChildProcess {
  const shell = resolvePowerShell(options?.env ?? process.env);
  // `-Command` collapses a script's exit code to 0 or 1, so forward it explicitly.
  const script = [
    [`& ${powershellLiteral(command)}`, ...args.map(powershellLiteral)].join(" "),
    "$ok = $?",
    "if ($LASTEXITCODE) { exit $LASTEXITCODE }",
    "if (-not $ok) { exit 1 }",
  ].join("; ");
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  return spawn(
    shell,
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
    options,
  );
}

/**
 * Spawn Claude Code. `.cmd`/`.bat` shims need a cmd.exe command line that is
 * escaped once and passed verbatim; `.ps1` needs a PowerShell host. Native
 * executables (and every POSIX command) are spawned directly.
 */
export function spawnCommand(
  command: string,
  args: string[],
  options: Parameters<typeof spawn>[2],
): ChildProcess {
  const child = startCommand(command, args, options);
  // A process that ends before it took its input fails the writes with EPIPE. Its exit says why; an unheard stream error
  // would end this whole process.
  child.stdin?.on("error", () => {});
  return child;
}

function startCommand(command: string, args: string[], options: Parameters<typeof spawn>[2]): ChildProcess {
  if (process.platform !== "win32") return spawn(command, args, options);
  if (/\.(?:cmd|bat)$/iu.test(command)) {
    const comspec = envValue(options?.env ?? {}, "COMSPEC") || process.env.COMSPEC || "cmd.exe";
    const line = `"${[escapeCmdCommand(command), ...args.map(escapeCmdArgument)].join(" ")}"`;
    return spawn(comspec, ["/d", "/s", "/c", line], { ...options, windowsVerbatimArguments: true });
  }
  if (/\.ps1$/iu.test(command)) return spawnPowerShellScript(command, args, options);
  return spawn(command, args, options);
}

/** The lines of its output, until that ends or is given up (`killProcessTree`). */
function linesOf(child: ChildProcess) {
  const reader = createInterface({ input: child.stdout!, crlfDelay: Infinity });
  child.stdout!.once("close", () => reader.close());
  return reader;
}

function childExit(child: ChildProcess): Promise<number> {
  return new Promise((resolve, reject) => {
    const exited = (code: number | null, signal: NodeJS.Signals | null) => {
      if (code !== null) resolve(code);
      else reject(new Error(`Claude Code exited from signal ${signal ?? "unknown"}`));
    };
    if (child.exitCode !== null || child.signalCode !== null) return exited(child.exitCode, child.signalCode);
    child.once("error", reject);
    child.once("exit", exited);
  });
}

export function killProcessTree(child: ChildProcess): void {
  // Also once it ended: what it started may hold its output open, and nothing waits for that.
  child.stdin?.destroy();
  child.stdout?.destroy();
  child.stderr?.destroy();
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/F", "/T", "/PID", String(child.pid)], {
      stdio: "ignore",
      windowsHide: true,
    });
    killer.unref();
    return;
  }
  // It runs in this process's own group, which Pi Roam ends with the worker, so it is killed alone. What it started ends
  // as its input closes: its helper, and the command itself behind a wrapper script.
  child.kill("SIGKILL");
}

class AsyncQueue<T> {
  private readonly values: T[] = [];
  private readonly waiters: Array<(value: IteratorResult<T>) => void> = [];
  private ended = false;
  private failure?: Error;

  push(value: T): void {
    const waiter = this.waiters.shift();
    if (waiter) waiter({ value, done: false });
    else this.values.push(value);
  }

  end(error?: Error): void {
    this.ended = true;
    this.failure = error;
    for (const waiter of this.waiters.splice(0)) waiter({ value: undefined, done: true });
  }

  async next(signal: AbortSignal | undefined, timeoutMs: number): Promise<T | undefined> {
    if (this.values.length) return this.values.shift();
    if (this.ended) {
      if (this.failure) throw this.failure;
      return undefined;
    }
    signal?.throwIfAborted();

    return new Promise<T | undefined>((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        fn();
      };
      const waiter = (item: IteratorResult<T>) =>
        finish(() => {
          if (item.done && this.failure) reject(this.failure);
          else resolve(item.done ? undefined : item.value);
        });
      const onAbort = () => finish(() => reject(signal?.reason ?? new Error("Claude Code request aborted")));
      const timer = setTimeout(() => finish(() => reject(new Error("Claude Code stream timed out"))), timeoutMs);
      this.waiters.push(waiter);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}

/** The variables set in `env` that would have the command log in or be paid another way. */
export function conflictingEnvironment(env: Record<string, string | undefined>): string[] {
  const conflicts = ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_FOUNDRY_API_KEY"].filter(
    (key) => !!env[key],
  );
  for (const key of ["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"]) {
    if (envFlagEnabled(env[key])) conflicts.push(key);
  }
  return conflicts;
}

function processEnvironment(
  input: Record<string, string | undefined> | undefined,
  extraBody: Record<string, unknown>,
  purpose: "request" | "discovery" = "request",
): Record<string, string> {
  const env = claudeEnvironment({ ...process.env, ...input });
  const conflicts = conflictingEnvironment(env);
  if (conflicts.length) {
    throw new Error(`Claude Code subscription provider refuses conflicting auth/backend overrides: ${conflicts.join(", ")}`);
  }
  delete env.CLAUDE_CODE_EXTRA_BODY;
  Object.assign(env, {
    CLAUDE_CODE_ENTRYPOINT: "pi-agent",
    ENABLE_TOOL_SEARCH: "false",
    DISABLE_AUTOUPDATER: "1",
    DISABLE_FEEDBACK_COMMAND: "1",
    CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: "1",
    CLAUDE_CODE_DISABLE_FILE_MENTIONS: "1",
    // Claude Code would add these as reminders to user messages and tool
    // results. The relay also strips anything else it adds there.
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    CLAUDE_CODE_MAX_RETRIES: "0",
    DISABLE_AUTO_COMPACT: "1",
    DISABLE_COMPACT: "1",
    CLAUDE_CODE_TOTAL_TOKENS_REMINDER: "off",
    DISABLE_ERROR_REPORTING: "1",
  });
  // These flags also disable the feature flags that unlock Claude Code's served
  // model catalog. Discovery inherits the user's choices instead of forcing them;
  // conversation workers remain isolated from nonessential traffic.
  if (purpose === "request") {
    env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
    env.DISABLE_TELEMETRY = "1";
  }
  if (typeof extraBody.max_tokens === "number") env.CLAUDE_CODE_MAX_OUTPUT_TOKENS = String(extraBody.max_tokens);
  return env;
}

/** Writes a frame stamped with a fresh uuid, which Claude Code echoes back on that frame's result. */
async function writeFrame(
  child: ChildProcess,
  frame: NativeFrame,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<string> {
  const { stdin } = child;
  if (!stdin?.writable) throw new Error("Claude Code stdin closed during history replay");
  const uuid = randomUUID();
  if (!stdin.write(`${JSON.stringify({ ...frame, uuid })}\n`)) {
    // A killed process closes its input without ever draining it.
    const over = new AbortController();
    const until = { signal: AbortSignal.any([over.signal, AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]) };
    try {
      await Promise.race([once(stdin, "drain", until), once(stdin, "close", until)]);
    } catch (error) {
      signal?.throwIfAborted();
      if (until.signal.aborted) throw new Error("Claude Code timed out taking its input");
      // The pipe broke because the process ended: its exit, read next, says why.
      if ((error as NodeJS.ErrnoException).code !== "EPIPE") throw error;
    } finally {
      over.abort();
    }
  }
  return uuid;
}

/**
 * Anthropic error types that stand for a server-side failure (HTTP 500 and 529).
 * Sent as an error event inside a 200 stream, they are as transient as the status.
 */
const SERVER_STREAM_ERROR_TYPES = new Set(["api_error", "overloaded_error"]);

/** True when the result names user messages and this turn's frame is not one of them. */
function resultIsForAnotherMessage(result: NativeResult, uuid: string): boolean {
  const ids = result.user_message_uuids;
  return Array.isArray(ids) && ids.length > 0 && !ids.includes(uuid);
}

function nativeErrorText(event: Extract<NativeOutputEvent, { type: "assistant" }>): string | undefined {
  const messageError = (event.message as Record<string, unknown>).error;
  if (!event.error && !messageError) return undefined;
  return event.message.content
    .filter((block): block is Extract<(typeof event.message.content)[number], { type: "text" }> => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

function withoutCacheControl(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutCacheControl);
  if (!value || typeof value !== "object") return value;
  const output: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (key !== "cache_control") output[key] = withoutCacheControl(child);
  }
  return output;
}

interface NativeRequestMessage {
  role?: string;
  content?: unknown;
}

function requestMessages(body: Buffer | undefined): NativeRequestMessage[] | undefined {
  if (!body) return undefined;
  try {
    const payload = JSON.parse(body.toString("utf8")) as { messages?: unknown };
    return Array.isArray(payload.messages) ? (payload.messages as NativeRequestMessage[]) : undefined;
  } catch {
    return undefined;
  }
}

function deriveInitialSystemMessages(body: Buffer | undefined): unknown[] | undefined {
  const messages = requestMessages(body);
  if (messages?.[0]?.role !== "user") return undefined;
  let end = 1;
  while (messages[end]?.role === "system") end += 1;
  const systems = messages.slice(1, end);

  // A replayed history from an older carrier has the date reminder at the
  // moving tail rather than in the initial environment reminder. Snapshot it
  // beside the environment so the next request has a stable prefix.
  let trailingStart = messages.length;
  while (trailingStart > end && messages[trailingStart - 1]?.role === "system") trailingStart -= 1;
  if (trailingStart < messages.length) systems.push(...messages.slice(trailingStart));
  return systems.length ? structuredClone(systems) : undefined;
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) =>
      block && typeof block === "object" && typeof (block as Record<string, unknown>).text === "string"
        ? ((block as Record<string, unknown>).text as string)
        : "",
    )
    .join("");
}

function setCacheBreakpoint(message: NativeRequestMessage): void {
  if (typeof message.content === "string") {
    message.content = [
      { type: "text", text: message.content, cache_control: { type: "ephemeral", ttl: "1h" } },
    ];
    return;
  }
  if (!Array.isArray(message.content) || message.content.length === 0) return;
  const last = message.content.at(-1);
  if (!last || typeof last !== "object") return;
  // One breakpoint per message: Claude Code may already have marked an earlier
  // block (e.g. a trailing date-reminder system message), and a second marker
  // here would exceed Anthropic's four-breakpoint limit.
  for (const block of message.content) {
    if (block && typeof block === "object") delete (block as Record<string, unknown>).cache_control;
  }
  (last as Record<string, unknown>).cache_control = { type: "ephemeral", ttl: "1h" };
}

function setReplayCacheBreakpoints(messages: NativeRequestMessage[]): void {
  // This function owns the conversation breakpoints. Claude Code marks its newest
  // user message; when a system message follows it (Pi's mid-session prompt update,
  // a tool change), keeping that marker next to the final and previous-query ones
  // made five markers and a 400 ("A maximum of 4 blocks with cache_control").
  // The same goes for Claude Code's own marked system tail (date reminder) once Pi's
  // system history follows it. Only the environment message (index 1) keeps its marker.
  messages.forEach((message, index) => {
    const environment = message.role === "system" && index === 1 && index < messages.length - 1;
    if (environment || !Array.isArray(message.content)) return;
    // Block level only: a cache_control key inside a tool call's input is the model's own data.
    for (const block of message.content) {
      if (!block || typeof block !== "object") continue;
      const own = block as Record<string, unknown>;
      delete own.cache_control;
      if (own.type === "tool_result") own.content = withoutCacheControl(own.content);
    }
  });
  const userIndexes = messages
    .map((message, index) => (message.role === "user" ? index : -1))
    .filter((index) => index >= 0);
  if (userIndexes.length >= 3) {
    // Claude permits four cache breakpoints. Its two system-prompt markers
    // consume half of them, so once a prior queried user exists, move the
    // native environment marker to that exact previous query boundary. This
    // avoids relying on automatic lookback (notably unreliable with images).
    for (const message of messages) {
      if (message.role === "system") message.content = withoutCacheControl(message.content);
    }
    setCacheBreakpoint(messages[userIndexes.at(-2)!]!);
  }

  // The final breakpoint goes on the newest non-system message. A date reminder
  // after it moves to the new end on the next turn, so a breakpoint on it would
  // cache a prefix that the next turn cannot read.
  const finalIndex = messages.findLastIndex((message) => message.role !== "system");
  for (const message of messages.slice(finalIndex + 1)) {
    message.content = withoutCacheControl(message.content);
  }

  if (finalIndex >= 0) {
    setCacheBreakpoint(messages[finalIndex]!);
  }
}

type ContentBlock = Record<string, unknown>;

function isBlock(value: unknown): value is ContentBlock {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Claude Code's note after an image it downscaled, mapping coordinates to the original. */
function isImageScaleNote(block: unknown): boolean {
  return (
    isBlock(block) &&
    block.type === "text" &&
    typeof block.text === "string" &&
    /^\[Image: original \d+x\d+/u.test(block.text)
  );
}

/** Claude Code's note in place of an image it removed to keep the request under its media limits. */
function isMediaRemovedNote(block: unknown): boolean {
  return (
    isBlock(block) &&
    block.type === "text" &&
    typeof block.text === "string" &&
    block.text.startsWith("[media removed: request limit.")
  );
}

function countImages(blocks: unknown[]): number {
  return blocks.filter((block) => isBlock(block) && block.type === "image").length;
}

/**
 * Rebuild native user content from Pi's canonical blocks. Claude Code adds
 * reminders (auto-memory, account context, attachments) to user messages and
 * appends them to tool-result text; none of that is Pi history. Canonical
 * blocks are matched in order to Claude Code's blocks by type, and anything
 * Claude Code added is dropped. Images are the exception: Claude Code may
 * downscale them and add a coordinate note, so its copies are kept. In a long
 * session it also removes the oldest images to fit its media limits; those
 * stay removed (sending them back would only hit the same limit), along with
 * the note Claude Code leaves in their place.
 */
function alignCanonicalContent(canonical: unknown[], wire: unknown[], where: string): unknown[] {
  const output: unknown[] = [];
  let cursor = 0;
  // Claude Code removes oldest first, so the missing images are the leading ones.
  let removedImages = Math.max(0, countImages(canonical) - countImages(wire));
  for (const [blockIndex, block] of canonical.entries()) {
    if (!isBlock(block)) throw new Error(`Claude Code request has an invalid canonical block in ${where}`);
    if (block.type === "image" && removedImages > 0) {
      removedImages -= 1;
      const note = wire.findIndex((candidate, position) => position >= cursor && isMediaRemovedNote(candidate));
      if (note >= 0) {
        output.push(withoutCacheControl(wire[note]));
        cursor = note + 1;
      }
      continue;
    }
    const index = wire.findIndex(
      (candidate, position) =>
        position >= cursor &&
        isBlock(candidate) &&
        candidate.type === block.type &&
        (block.type !== "tool_result" || candidate.tool_use_id === block.tool_use_id),
    );
    if (index < 0) throw new Error(`Claude Code request lost a ${String(block.type)} block in ${where}`);
    const native = wire[index] as ContentBlock;
    cursor = index + 1;

    if (block.type === "image") {
      output.push(withoutCacheControl(native));
      // Pi writes its own note after images it resized; that note is canonical
      // and is matched as ordinary text below, not taken as Claude Code's.
      if (isImageScaleNote(wire[cursor]) && !isImageScaleNote(canonical[blockIndex + 1])) {
        output.push(withoutCacheControl(wire[cursor++]));
      }
    } else if (block.type === "tool_result" && Array.isArray(block.content) && Array.isArray(native.content)) {
      output.push({ ...structuredClone(block), content: alignCanonicalContent(block.content, native.content, where) });
    } else {
      output.push(structuredClone(block));
    }
  }
  return output;
}

/** Replace every native user message's content with Pi's canonical content for it. */
function restoreCanonicalUserContent(messages: NativeRequestMessage[], frames: NativeFrame[]): void {
  const canonical = frames.filter((frame) => frame.type === "user");
  const native = messages.filter((message) => message.role === "user");
  if (native.length !== canonical.length) {
    throw new Error(
      `Claude Code request has ${native.length} user messages where Pi's history has ${canonical.length}`,
    );
  }
  const answers = messages.filter((message) => message.role === "assistant").length;
  if (answers !== frames.length - canonical.length) {
    throw new Error(
      `Claude Code request has ${answers} answers where Pi's history has ${frames.length - canonical.length}`,
    );
  }
  native.forEach((message, index) => {
    const wire = Array.isArray(message.content)
      ? message.content
      : typeof message.content === "string"
        ? [{ type: "text", text: message.content }]
        : [];
    // Keep Claude Code's breakpoint on this message even if it marked a dropped block.
    const marker = (wire.findLast((block) => isBlock(block) && block.cache_control) as ContentBlock | undefined)
      ?.cache_control;
    const content = alignCanonicalContent(canonical[index]!.message.content, wire, `user message ${index}`);
    if (marker && content.length) {
      content[content.length - 1] = { ...(content.at(-1) as ContentBlock), cache_control: structuredClone(marker) };
    }
    message.content = content;
  });
}

/**
 * The request's messages from Pi's history alone, with the system messages Claude Code has at its start and end. Images
 * go as Pi has them, not as Claude Code scaled them.
 */
function messagesFromPi(messages: NativeRequestMessage[], frames: NativeFrame[]): NativeRequestMessage[] {
  const [first, ...rest] = frames.map(
    ({ message }): NativeRequestMessage => ({
      role: message.role,
      // Anthropic refuses blank text, which an answer can hold beside its other blocks.
      content: structuredClone(message.content).filter(
        (block) => !isBlock(block) || block.type !== "text" || String(block.text).trim(),
      ),
    }),
  );
  const lastOther = messages.findLastIndex((message) => message.role !== "system");
  return [
    first!,
    ...messages.slice(1, leadingSystemEnd(messages)),
    ...rest,
    // What only repeats the start is dropped later (`withoutRepeatedSystemMessages`).
    ...(rest.length ? messages.slice(lastOther + 1) : []),
  ];
}

function injectNativeSystemMessages(
  messages: NativeRequestMessage[],
  injections: NativeSystemInjection[],
): NativeRequestMessage[] {
  const byAssistant = new Map<number, NativeRequestMessage[]>();
  const trailing: NativeRequestMessage[] = [];
  for (const injection of injections) {
    const message = { role: "system", content: structuredClone(injection.content) };
    if (injection.beforeAssistant === null) trailing.push(message);
    else {
      const pending = byAssistant.get(injection.beforeAssistant) ?? [];
      pending.push(message);
      byAssistant.set(injection.beforeAssistant, pending);
    }
  }

  const output: NativeRequestMessage[] = [];
  let assistantOrdinal = 0;
  for (const message of messages) {
    if (message.role === "assistant") {
      output.push(...(byAssistant.get(assistantOrdinal) ?? []));
      byAssistant.delete(assistantOrdinal);
      assistantOrdinal += 1;
    }
    output.push(message);
  }
  if (byAssistant.size > 0) throw new Error("Claude Code request lost an assistant boundary needed by system history");
  output.push(...trailing);
  return output;
}

function normalizeLeadingSystemCache(system: unknown): void {
  if (!Array.isArray(system)) return;
  for (const block of system) {
    if (block && typeof block === "object") delete (block as Record<string, unknown>).cache_control;
  }
  const last = system.at(-1);
  if (last && typeof last === "object") {
    (last as Record<string, unknown>).cache_control = { type: "ephemeral", ttl: "1h" };
  }
}

/** Index after the system messages that follow the first user message. */
function leadingSystemEnd(messages: NativeRequestMessage[]): number {
  let end = 1;
  while (messages[end]?.role === "system") end += 1;

  return end;
}

/** The text of the system messages that follow the first user message. */
function leadingSystemText(messages: NativeRequestMessage[]): string {
  return messages
    .slice(1, leadingSystemEnd(messages))
    .map((message) => contentText(message.content))
    .join("\n");
}

/**
 * Drop later system messages that only repeat the leading ones. Claude Code
 * appends a date reminder after the newest message when it replays a history,
 * but a warm process does not have it at that position. Kept anywhere past the
 * leading block, the copy changes the request prefix between turns and the
 * prompt cache misses. The leading environment message already carries it.
 */
function withoutRepeatedSystemMessages(messages: NativeRequestMessage[]): NativeRequestMessage[] {
  const leadingEnd = leadingSystemEnd(messages);
  const leadingText = leadingSystemText(messages);

  return messages.filter((message, index) => {
    if (index < leadingEnd || message.role !== "system") {
      return true;
    }

    const text = contentText(message.content);

    return !text || !leadingText.includes(text);
  });
}

const DATE_REMINDER = /^Today's date is \d{4}-\d{2}-\d{2}\.$/u;

/** The text of a block that holds only Claude Code's date reminder. */
function dateReminderText(block: unknown): string | undefined {
  const text = isBlock(block) && block.type === "text" && typeof block.text === "string" ? block.text.trim() : "";

  return DATE_REMINDER.test(text) ? text : undefined;
}

/**
 * Move Claude Code's newest date reminder to the end of the request. After the
 * date changes, the reminder no longer repeats the leading block, and a warm
 * process keeps it where its previous request ended while a fresh one appends
 * it after the newest message. At the end, after the final cache breakpoint,
 * both layouts share the prefix and the model still learns the new date.
 * Older date reminders past the leading block, and one that repeats the
 * leading block, are dropped.
 */
function withDateReminderAtEnd(messages: NativeRequestMessage[]): NativeRequestMessage[] {
  const leadingEnd = leadingSystemEnd(messages);
  const dates: string[] = [];
  const output = messages.flatMap((message, index) => {
    const blocks = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;

    if (index < leadingEnd || message.role !== "system" || !Array.isArray(blocks)) {
      return [message];
    }

    const rest = blocks.filter((block) => dateReminderText(block) === undefined);
    dates.push(...blocks.map(dateReminderText).filter((date) => date !== undefined));

    if (rest.length === blocks.length) {
      return [message];
    }

    return rest.length ? [{ ...message, content: rest }] : [];
  });

  const newest = dates.at(-1);

  if (!newest || leadingSystemText(messages).includes(newest)) {
    return output;
  }

  return [...output, { role: "system", content: newest }];
}

/**
 * Give Claude Code's request Pi's history. One that doesn't line up with it is refused; with `onRebuild` its messages
 * are built from Pi's history alone instead, and that is told why, so that no history ends a conversation for good.
 */
export function rewriteInitialRequest(
  body: Buffer,
  frames: NativeFrame[],
  initialSystemMessages: unknown[] | undefined,
  nativeSystemInjections?: NativeSystemInjection[],
  onRebuild?: (reason: string) => void,
): Buffer {
  const payload = JSON.parse(body.toString("utf8")) as {
    messages?: NativeRequestMessage[];
    system?: unknown;
  };
  let messages = payload.messages;
  let rebuilt = false;
  try {
    const first = messages?.[0];
    // Claude Code sends a plain string when the prompt looks like a slash command ("/tmp/x.jpg ...").
    if (first?.role === "user" && typeof first.content === "string") {
      first.content = [{ type: "text", text: first.content }];
    }
    if (first?.role !== "user" || !Array.isArray(first.content)) {
      throw new Error("Claude Code request is missing its initial user message");
    }
    restoreCanonicalUserContent(messages!, frames);
  } catch (error) {
    if (!onRebuild) throw error;
    onRebuild(error instanceof Error ? error.message : String(error));
    messages = messagesFromPi(messages ?? [], frames);
    rebuilt = true;
  }

  if (initialSystemMessages?.length && messages) {
    let systemEnd = 1;
    while (messages[systemEnd]?.role === "system") systemEnd += 1;
    messages.splice(1, systemEnd - 1, ...(structuredClone(initialSystemMessages) as NativeRequestMessage[]));
  }
  if (messages) {
    messages = withDateReminderAtEnd(withoutRepeatedSystemMessages(messages));
    payload.messages = messages;
  }

  if (nativeSystemInjections) {
    messages = injectNativeSystemMessages(messages!, nativeSystemInjections);
    payload.messages = messages;
    normalizeLeadingSystemCache(payload.system);
  }
  if (initialSystemMessages?.length || nativeSystemInjections || rebuilt) setReplayCacheBreakpoints(messages!);

  return Buffer.from(JSON.stringify(payload));
}

const CLAUDE_PROCESS_MAX_AGE_MS = 5 * 60 * 1_000;
const MAX_CACHED_CLAUDE_PROCESSES = 2;

interface ClaudeLaunchPlan {
  env: Record<string, string>;
  fingerprint: string;
  timeoutMs: number;
}

function canonicalJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .filter(([, child]) => child !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`)
    .join(",")}}`;
}

function digest(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function frameHistoryHash(frames: NativeFrame[]): string {
  return digest(
    frames.map((frame) => ({
      type: frame.type,
      // Allowlist: commit() builds its frame without the replay-only model tag; add new frame fields here too.
      message: { role: frame.message.role, content: frame.message.content },
    })),
  );
}

function launchPlan(input: RunClaudeInput): ClaudeLaunchPlan {
  const timeoutMs = input.timeoutMs ?? 180_000;
  const env = processEnvironment(input.env, input.extraBody);
  return {
    env,
    timeoutMs,
    fingerprint: digest({
      command: configuredCommand(env),
      cwd: input.cwd ?? "",
      env,
      extraBody: input.extraBody,
      manifest: input.manifest,
      model: input.model,
      systemPrompt: input.systemPrompt,
      timeoutMs,
      upstreamUrl: input.upstreamUrl ?? "https://api.anthropic.com",
    }),
  };
}

class ClaudeProcess {
  busy = false;
  readonly createdAt = Date.now();
  lastUsed = this.createdAt;

  private tipHash?: string;
  private expiryTimer?: NodeJS.Timeout;
  private closed = false;
  private delivered = false;
  private refused = false;

  readonly fingerprint: string;
  private readonly root: string;
  private readonly child: ChildProcess;
  private readonly relay: TurnRelay;
  private readonly queue: AsyncQueue<NativeOutputEvent>;
  private readonly readTask: Promise<void>;
  private readonly exitOutcome: Promise<{ code?: number; error?: Error }>;
  private readonly timeoutMs: number;

  private constructor(
    fingerprint: string,
    root: string,
    child: ChildProcess,
    relay: TurnRelay,
    queue: AsyncQueue<NativeOutputEvent>,
    readTask: Promise<void>,
    exitOutcome: Promise<{ code?: number; error?: Error }>,
    timeoutMs: number,
  ) {
    this.fingerprint = fingerprint;
    this.root = root;
    this.child = child;
    this.relay = relay;
    this.queue = queue;
    this.readTask = readTask;
    this.exitOutcome = exitOutcome;
    this.timeoutMs = timeoutMs;
    child.stderr?.resume();
  }

  static async create(input: RunClaudeInput, plan: ClaudeLaunchPlan): Promise<ClaudeProcess> {
    input.signal?.throwIfAborted();
    const command = await readyClaudeCommand({ ...process.env, ...input.env }, input.signal);

    const root = await runFolder();
    const toolsPath = join(root, "tools.json");
    const settingsPath = join(root, "settings.json");
    const systemPath = join(root, "system.md");
    const inertMcpPath = join(root, "inert-mcp.mjs");
    let child: ChildProcess | undefined;
    let relay: TurnRelay | undefined;

    try {
      await Promise.all([
        writeFile(toolsPath, JSON.stringify(input.manifest), "utf8"),
        writeFile(settingsPath, JSON.stringify({ env: { CLAUDE_CODE_EXTRA_BODY: JSON.stringify(input.extraBody) } }), "utf8"),
        writeFile(systemPath, input.systemPrompt, "utf8"),
        writeFile(inertMcpPath, INERT_MCP, "utf8"),
      ]);

      relay = new TurnRelay(input.upstreamUrl ?? "https://api.anthropic.com", plan.timeoutMs);
      const env = { ...plan.env, ANTHROPIC_BASE_URL: await relay.start() };
      const mcp = {
        mcpServers: {
          // Standalone Pi is a Bun-compiled binary, so process.execPath is `pi`
          // itself rather than a JS runtime. BUN_BE_BUN makes it run the script
          // as Bun; Node ignores it.
          pi: { command: process.execPath, args: [inertMcpPath, toolsPath], env: { BUN_BE_BUN: "1" } },
        },
      };
      const args = [
        "-p",
        "--model",
        input.model,
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--tools",
        "",
        "--system-prompt-file",
        systemPath,
        "--settings",
        settingsPath,
        "--setting-sources",
        "",
        "--strict-mcp-config",
        "--disable-slash-commands",
        "--max-turns",
        "1",
        "--permission-mode",
        "dontAsk",
        "--no-session-persistence",
        "--mcp-config",
        JSON.stringify(mcp),
      ];

      child = spawnCommand(command, args, {
        // Claude Code tells the model its process cwd. Keep transport files
        // private while exposing Pi's real working directory to the model.
        cwd: input.cwd ?? (await emptyFolder()),
        env,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
          const queue = new AsyncQueue<NativeOutputEvent>();
      const reader = linesOf(child);
      const readTask = (async () => {
        try {
          for await (const line of reader) {
            if (!line.trim()) continue;
            try {
              queue.push(JSON.parse(line) as NativeOutputEvent);
            } catch {
              throw new Error("Invalid Claude Code stream-json output");
            }
          }
          queue.end();
        } catch (error) {
          queue.end(error instanceof Error ? error : new Error(String(error)));
        }
      })();
      const exitOutcome = childExit(child).then(
        (code) => ({ code }),
        (error: unknown) => ({ error: error instanceof Error ? error : new Error(String(error)) }),
      );
      return new ClaudeProcess(plan.fingerprint, root, child, relay, queue, readTask, exitOutcome, plan.timeoutMs);
    } catch (error) {
      relay?.abort();
      if (child && child.exitCode === null) killProcessTree(child);
      await relay?.close();
      await rm(root, { recursive: true, force: true });
      throw error;
    }
  }

  isAlive(): boolean {
    return !this.closed && this.child.exitCode === null && !!this.child.stdin?.writable;
  }

  isExpired(now = Date.now()): boolean {
    return now - this.createdAt >= CLAUDE_PROCESS_MAX_AGE_MS;
  }

  canContinue(input: RunClaudeInput): boolean {
    if (!this.tipHash || input.frames.length === 0) return false;
    return frameHistoryHash(input.frames.slice(0, -1)) === this.tipHash;
  }

  clearExpiryTimer(): void {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = undefined;
  }

  /** Mark the worker idle and schedule its close for the end of its lifetime. */
  armExpiryTimer(expire: () => void): void {
    this.clearExpiryTimer();
    this.lastUsed = Date.now();
    const remainingLifetime = CLAUDE_PROCESS_MAX_AGE_MS - (this.lastUsed - this.createdAt);
    this.expiryTimer = setTimeout(expire, Math.max(0, remainingLifetime));
    this.expiryTimer.unref?.();
  }

  commit(input: RunClaudeInput, message: NativeMessage): boolean {
    // Claude Code executes MCP calls internally before emitting its max-turns
    // result. Our inert MCP response is therefore part of its hidden history,
    // while Pi will append the real tool result. That state is not a faithful
    // continuation and must be discarded; the next request replays from Pi.
    if (message.content.some((block) => block.type === "tool_use")) {
      this.tipHash = undefined;
      return false;
    }
    // After an answer without visible text, Claude Code adds "[Your previous response had no visible output…]" to the
    // next user message of its own history, which Pi's lacks: replay from Pi.
    if (!isVisibleAnswer(message.content)) {
      this.tipHash = undefined;
      return false;
    }
    this.tipHash = frameHistoryHash([
      ...input.frames,
      { type: "assistant", message: { role: "assistant", content: message.content } },
    ]);
    return true;
  }

  /** True once the current turn streamed output or reached the upstream API, which a request refused here did not. */
  get startedOutput(): boolean {
    return this.delivered || (this.relay.used && !this.refused);
  }

  async run(input: RunClaudeInput, continuation: boolean): Promise<RunClaudeOutput> {
    if (!this.isAlive()) throw new Error("Claude Code process is no longer available");
    input.signal?.throwIfAborted();

    let sawMessageStop = false;
    this.delivered = false;
    this.refused = false;
    const deliver = (event: AnthropicStreamEvent) => {
      this.delivered = true;
      if (event.type === "message_stop") sawMessageStop = true;
      input.onEvent?.(event);
    };
    let rewriteFailure: string | undefined;
    let rebuilt: string | undefined;
    const transform = (asked: boolean) => (body: Buffer) => {
      try {
        // An old Claude Code asks while it only takes the history. That answer would be paid for and thrown away.
        if (!asked) throw new Error("Claude Code sent a request before it had the whole history");
        return rewriteInitialRequest(
          body,
          input.frames,
          input.initialSystemMessages,
          input.nativeSystemInjections,
          // A warm process is refused: a fresh one, which replays Pi's history, is tried first.
          continuation ? undefined : (reason) => (rebuilt = reason),
        );
      } catch (error) {
        this.refused = true;
        rewriteFailure = error instanceof Error ? error.message : String(error);
        throw error;
      }
    };
    this.relay.beginTurn(deliver, transform(false), input.betas);

    const abort = () => {
      this.relay.abort();
      this.closeNow();
    };
    input.signal?.addEventListener("abort", abort, { once: true });
    const assistants: NativeMessage[] = [];
    let result: NativeResult | undefined;
    let nativeError: string | undefined;
    let turnUuid: string | undefined;
    let rateLimit: RateLimitInfo | undefined;

    try {
      const frames = continuation ? input.frames.slice(-1) : input.frames;
      for (const frame of frames) {
        if (frame.type === "user" && frame.shouldQuery !== false) this.relay.transformRequest = transform(true);
        const uuid = await writeFrame(this.child, frame, input.signal, this.timeoutMs);
        if (frame.shouldQuery === false) {
          for (;;) {
            const event = await this.queue.next(input.signal, this.timeoutMs);
            if (!event) throw await this.exitError("Claude Code exited before acknowledging history replay");
            if (event.type === "result") {
              if (event.num_turns !== 0 || event.is_error) {
                throw new Error(`Claude Code rejected zero-turn history replay. ${STUCK_HINT}`);
              }
              break;
            }
          }
        } else {
          turnUuid = uuid;
        }
      }

      for (;;) {
        const event = await this.queue.next(input.signal, this.timeoutMs);
        if (!event) throw await this.exitError("Claude Code exited before completing its response");
        if (event.type === "assistant") {
          const error = nativeErrorText(event);
          if (error !== undefined) nativeError = error;
          else assistants.push(event.message);
        } else if (event.type === "result") {
          // A late result from an earlier turn may still sit in the queue.
          if (turnUuid && resultIsForAnotherMessage(event, turnUuid)) continue;
          result = event;
          break;
        } else if (event.type === "rate_limit_event") {
          if (event.rate_limit_info && typeof event.rate_limit_info === "object") {
            // Ids of the account's own limits, which nobody can read.
            const { usageScopes: _, ...info } = event.rate_limit_info;
            rateLimit = info;
            input.onRateLimit?.(info);
          }
        } else if (event.type === "stream_event" && !this.relay.used) {
          deliver(event.event);
        }
      }
      await this.relay.settled();
      input.signal?.throwIfAborted();
      if (rewriteFailure) throw new Error(`Claude Code request rewrite failed: ${rewriteFailure}. ${STUCK_HINT}`);

      let message: NativeMessage | undefined;
      if (this.relay.used) {
        if (this.relay.status !== 200 || !this.relay.capture.complete || !this.relay.capture.message) {
          let detail = `status ${this.relay.status ?? "unknown"}, capture ${this.relay.capture.complete ? "complete" : "incomplete"}`;
          if (this.relay.failure) detail += `, relay failure ${this.relay.failure}`;
          if (this.relay.denied) detail += `, native retries denied ${this.relay.denied}`;
          const upstreamError = this.relay.errorText();
          if (upstreamError) detail += `, upstream said: ${upstreamError.slice(0, 500)}`;
          // Claude Code's native retries are off, so Pi's retry classifier is the
          // only retry left. Word transient failures so it recognizes them.
          if (this.relay.status === 200 && !this.relay.capture.complete && !upstreamError) {
            // A dropped stream with no upstream error is a transport failure.
            throw new Error(`Claude Code upstream stream ended before message_stop (${detail})`);
          }
          if (this.relay.status === undefined && this.relay.upstreamFailed) {
            // The connection to Anthropic failed before any response status.
            throw new Error(`Claude Code upstream connection lost before a response (${detail})`);
          }
          const streamErrorType = this.relay.capture.errorType;
          if (
            (this.relay.status !== undefined && this.relay.status >= 500) ||
            (streamErrorType !== undefined && SERVER_STREAM_ERROR_TYPES.has(streamErrorType))
          ) {
            // 5xx such as 529 (overloaded) are transient regardless of the body, and so
            // is the same failure reported as an error event in a 200 stream.
            throw new Error(`Claude Code upstream server error (${detail})`);
          }
          throw new Error(`Incomplete Claude Code upstream response (${detail})`);
        }
        message = this.relay.capture.message;
        sawMessageStop = true;
      } else {
        message = assistants.at(-1);
      }

      // Native error assistants are not collected; report their text instead of "Incomplete".
      if (!message && nativeError) throw new Error(`Claude Code API error: ${nativeError}`);
      if (!message || !sawMessageStop || !result) {
        // Worded for pi-ai's retry classifier ("ended without").
        throw new Error("Incomplete Claude Code response: stream ended without assistant, message_stop and one result");
      }

      const nativeFailureHandled = this.relay.denied > 0 || message.stop_reason === "refusal";
      if (nativeError && !nativeFailureHandled) throw new Error(`Claude Code API error: ${nativeError}`);
      const hasTools = message.content.some((block) => block.type === "tool_use");
      const maxTurnsBoundary = hasTools && result.subtype === "error_max_turns";
      if (!maxTurnsBoundary && !nativeFailureHandled && (result.is_error || result.subtype !== "success")) {
        throw new Error(`Claude Code request failed: ${result.subtype ?? "unknown result"}`);
      }

      const usage = message.usage ?? result.usage;
      if (!usage || typeof usage.input_tokens !== "number" || typeof usage.output_tokens !== "number") {
        throw new Error("Claude Code response did not include complete token usage");
      }

      // The response is already charged at this point, but stopping here keeps
      // Pi's agent loop from issuing more requests against usage credits.
      if (rateLimit?.isUsingOverage === true && !usageCreditsAllowed({ ...process.env, ...input.env })) {
        throw usageCreditsChargeError(rateLimit);
      }

      return {
        message,
        result,
        usage,
        exitCode: this.child.exitCode ?? 0,
        relay: {
          upstreamRequests: Number(this.relay.used),
          blockedRequests: this.relay.denied,
          requestId: this.relay.requestId,
          ...(rebuilt !== undefined && { rebuilt }),
        },
        initialSystemMessages:
          input.initialSystemMessages ?? deriveInitialSystemMessages(this.relay.originalRequestBody),
        rateLimit,
      };
    } catch (error) {
      // Whatever else went wrong: an answer paid from usage credits must not be tried again.
      if (rateLimit?.isUsingOverage === true && !usageCreditsAllowed({ ...process.env, ...input.env })) {
        throw usageCreditsChargeError(rateLimit);
      }
      throw error;
    } finally {
      input.signal?.removeEventListener("abort", abort);
      this.relay.finishTurn();
    }
  }

  async close(): Promise<void> {
    this.closeNow();
    await Promise.allSettled([this.readTask, this.exitOutcome, this.relay.close()]);
    await rm(this.root, { recursive: true, force: true });
  }

  private closeNow(): void {
    if (this.closed) return;
    this.closed = true;
    this.clearExpiryTimer();
    this.relay.abort();
    killProcessTree(this.child);
  }

  private async exitError(fallback: string): Promise<Error> {
    const { code, error } = await this.exitOutcome;
    // Worded for pi-ai's retry classifier, as a stream cut off is. What the command wrote to stderr is not told: it can name
    // the account.
    return new Error(`${fallback}: stream ended without a result (${error?.message ?? `exit ${code}`})`);
  }
}

interface AcquiredProcess {
  worker: ClaudeProcess;
  retained: boolean;
  continuation: boolean;
  sessionId?: string;
}

const processCache = new Map<string, ClaudeProcess>();
let keeping = true;

/** Whether a process is kept for its session's next turn: not by a plugin that was let go, whose last turns end theirs. */
export function keepProcesses(keep: boolean): void {
  keeping = keep;
}
let managerTail: Promise<void> = Promise.resolve();

async function withManagerLock<T>(operation: () => Promise<T> | T): Promise<T> {
  const previous = managerTail;
  let release!: () => void;
  managerTail = new Promise<void>((resolve) => (release = resolve));
  await previous;
  try {
    return await operation();
  } finally {
    release();
  }
}

async function expireProcess(sessionId: string, worker: ClaudeProcess): Promise<void> {
  const expired = await withManagerLock(() => {
    if (processCache.get(sessionId) !== worker || worker.busy || !worker.isExpired()) return false;
    processCache.delete(sessionId);
    return true;
  });
  if (expired) await worker.close();
}

/** Drop a worker from the warm cache (if it is still there) and close it. */
async function discardProcess(acquired: AcquiredProcess): Promise<void> {
  const { sessionId, worker } = acquired;
  if (sessionId && processCache.get(sessionId) === worker) {
    await withManagerLock(() => {
      if (processCache.get(sessionId) === worker) processCache.delete(sessionId);
    });
  }
  await worker.close();
}

async function acquireProcess(input: RunClaudeInput, plan: ClaudeLaunchPlan): Promise<AcquiredProcess> {
  return withManagerLock(async () => {
    const sessionId = input.sessionId;
    const cached = sessionId ? processCache.get(sessionId) : undefined;
    if (cached && !cached.busy) {
      cached.clearExpiryTimer();
      if (
        cached.isAlive() &&
        !cached.isExpired() &&
        cached.fingerprint === plan.fingerprint &&
        cached.canContinue(input)
      ) {
        cached.busy = true;
        return { worker: cached, retained: true, continuation: true, sessionId };
      }
      processCache.delete(sessionId!);
      await cached.close();
    }

    // A concurrent request must not mutate the cached conversation. It gets a
    // one-shot process, as does a request without Pi's stable session ID.
    const retain = keeping && !!sessionId && !cached?.busy;
    if (retain) {
      while (processCache.size >= MAX_CACHED_CLAUDE_PROCESSES) {
        const victim = [...processCache.entries()]
          .filter(([, worker]) => !worker.busy)
          .sort((left, right) => left[1].lastUsed - right[1].lastUsed)[0];
        if (!victim) break;
        processCache.delete(victim[0]);
        await victim[1].close();
      }
    }

    const worker = await ClaudeProcess.create(input, plan);
    worker.busy = true;
    const retained = retain && processCache.size < MAX_CACHED_CLAUDE_PROCESSES;
    if (retained) processCache.set(sessionId!, worker);
    return { worker, retained, continuation: false, sessionId };
  });
}

/**
 * Close warm Claude processes for one Pi session, or all sessions. One that is answering is only let go: it is closed with
 * its turn, so a plugin's reload breaks no answer. With the worker it ends anyway.
 */
export async function closeClaudeProcesses(sessionId?: string): Promise<void> {
  const workers = await withManagerLock(() => {
    if (sessionId) {
      const worker = processCache.get(sessionId);
      processCache.delete(sessionId);
      return worker ? [worker] : [];
    }
    const all = [...processCache.values()];
    processCache.clear();
    return all;
  });
  await Promise.allSettled(workers.filter((worker) => !worker.busy).map((worker) => worker.close()));
}

/** Test/debug visibility without exposing child processes themselves. */
export function cachedClaudeProcessCount(): number {
  return processCache.size;
}


export async function runClaudeRequest(input: RunClaudeInput): Promise<RunClaudeOutput> {
  input.signal?.throwIfAborted();
  const plan = launchPlan(input);
  const acquired = await acquireProcess(input, plan);
  try {
    const output = await acquired.worker.run(input, acquired.continuation);
    // One whose history didn't line up wouldn't next time either.
    const stable = output.relay.rebuilt === undefined && acquired.worker.commit(input, output.message);
    if (
      stable &&
      acquired.retained &&
      acquired.sessionId &&
      processCache.get(acquired.sessionId) === acquired.worker
    ) {
      acquired.worker.busy = false;
      acquired.worker.armExpiryTimer(() => {
        void expireProcess(acquired.sessionId!, acquired.worker);
      });
    } else {
      await discardProcess(acquired);
    }
    return output;
  } catch (error) {
    await discardProcess(acquired);
    // A warm process can hold stale hidden state, also a history that isn't Pi's. If it failed before streaming
    // or reaching the API, nothing was shown or charged, so replay once on a fresh process.
    if (acquired.continuation && !acquired.worker.startedOutput && !input.signal?.aborted) {
      return runClaudeRequest(input);
    }
    throw error;
  }
}
