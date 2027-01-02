// A rule the harness holds instead of a line in a prompt. It looks at one tool's calls or at final answers, runs a plain
// check, asks a cheap model only about what the check found, and acts: refuses a call once with the fix, changes its
// arguments, has the run go on once, or does something beside the answer. Every firing is noted with a line. The rules of
// a plugin lie in its `rules.ts`, whose `RULES` `plugins/rules.mjs` reads: it fails while their `replaces` words stand.
import { type Context, type JsonObject, type RegistryValue, reportError } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type AssistantMessage,
	defineExtension,
	GenerationTask,
	type HookApi,
	hook,
	type ToolHookCall,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";

/**
 * What a check saw, as a short line for the record, never others' words; `undefined`: nothing. With `told`, what a refusal
 * tells the agent beside its own words, as what the check found: it goes to the agent alone.
 */
type Found = string | { readonly line: string; readonly told: string } | undefined;

type Rule<Seen> = {
	/** Short, unique on this Pi: `no-sleep`. */
	readonly name: string;
	/** Words of a prompt or of AGENTS.md this rule makes needless; `plugins/rules.mjs` fails while one still stands. */
	readonly replaces: readonly string[];
	readonly check: (seen: Seen, api: HookApi, context: Context) => Found | Promise<Found>;
	/** Asked only about what the check found (`told` too): a function that answers yes or no, and the least probability that acts. */
	readonly classify?: {
		readonly name: string;
		readonly input: (seen: Seen, told: string) => string;
		readonly least: number;
	};
};

export type ToolRule = Rule<ToolHookCall> & {
	/** Its tool's names: a direct tool's short one and the one scripts call behind code mode, where they differ. */
	readonly tool: string | readonly string[];
	/** `refuse`: the call fails with these words of the fix; made once more, it runs. `arguments`: it runs with these. */
	readonly act: { readonly refuse: string } | { readonly arguments: (call: ToolHookCall) => JsonObject };
};

export type AnswerRule = Rule<AssistantMessage> & {
	readonly tool?: undefined;
	/** `continue`: the run goes on with these words after "A rule of the harness: ", once; the next answer stands. The page shows them as the agent's input, with no sender block: Durable's continue can't name one. `do`: done beside it, the answer stands. */
	readonly act:
		| { readonly continue: string }
		| { readonly do: (answer: AssistantMessage, api: HookApi, context: Context) => Promise<void> };
};

export type AnyRule = ToolRule | AnswerRule;

/** Declared by the core (`../agent/contract.rules.ts`) and given by `ultimate.functions`. */
export type RuleHelp = {
	/** The probability of yes that function `name`, one that classifies yes or no, gives `input`; a throw says why none. */
	readonly classify: (
		asked: { readonly name: string; readonly input: string; readonly conversation: ConversationKey },
		context: Context,
	) => Promise<number>;
	/** Notes that rule `rule` fired, with what it saw and did. */
	readonly fired: (
		fire: { readonly rule: string; readonly line: string; readonly conversation: ConversationKey },
		context: Context,
	) => Promise<void>;
};

/** What a call gets, kept for it: every wake runs `beforeTool` again. */
type Decision = { readonly pass: true } | { readonly block: string } | { readonly arguments: JsonObject };

/** The hooks of plugin `plugin`'s `rules`, for its `HarnessPlugins`. */
export function rulesExtension(plugin: string, rules: readonly AnyRule[], help: RegistryValue<RuleHelp | undefined>) {
	/** `<conversation> <rule>`: its last firing there refused the call, or had the run go on. */
	const once = new Set<string>();

	/** Whether `rule` acts on `seen`: its check found something and its model, if it has one, agrees. Notes why not. */
	async function fires<Seen>(rule: Rule<Seen>, seen: Seen, api: HookApi, context: Context) {
		const conversation = conversationKey(api.conversationId);
		const key = `${conversation} ${rule.name}`;
		const checked = await rule.check(seen, api, context);
		if (checked === undefined) {
			once.delete(key);
			return undefined;
		}
		const [found, told] = typeof checked === "string" ? [checked, ""] : [checked.line, checked.told];
		// Awaited: a refused call's invocation ends with its answer, and what it started with it.
		const note = (did: string) =>
			(
				help.value?.fired({ rule: rule.name, line: `${found}: ${did}`, conversation }, context) ?? Promise.resolve()
			).catch((error) => reportError(`${plugin}: noting rule ${rule.name}`, error, context));
		if (rule.classify !== undefined) {
			const { name, input, least } = rule.classify;
			const yes = await (
				help.value?.classify({ name, input: input(seen, told), conversation }, context) ??
				Promise.reject(new Error("no plugin offers a model for it"))
			).catch((error: unknown) => {
				return note(
					`let pass, its model gave no answer (${error instanceof Error ? error.message : String(error)})`,
				).then(() => undefined);
			});
			if (yes === undefined) return undefined;
			if (yes < least) {
				// Nothing it acts on: the next call it does act on is refused anew.
				once.delete(key);
				await note(`let pass, its model said ${yes.toFixed(2)}`);
				return undefined;
			}
		}
		const again = once.has(key);
		if (again) once.delete(key);
		else once.add(key);
		return { again, note, told };
	}

	const toolRules = rules.filter((rule): rule is ToolRule => rule.tool !== undefined);
	const answerRules = rules.filter((rule): rule is AnswerRule => rule.tool === undefined);
	return defineExtension({
		name: `${plugin}.rules`,
		hooks: [
			hook(ToolTask, {
				beforeTool: async (call, api, context) => {
					let args: JsonObject | undefined;
					for (const rule of toolRules) {
						if (![rule.tool].flat().includes(call.name)) continue;
						const memo = `rule ${rule.name}`;
						const decided =
							(await api.memo<Decision>(memo, context)) ??
							(await api.memo<Decision>(memo, await decide(rule, call, api, context), context));
						if ("block" in decided) return { block: decided.block };
						if ("arguments" in decided) args = decided.arguments;
					}
					return args === undefined ? undefined : { arguments: args };
				},
			}),
			hook(GenerationTask, {
				onYield: async (answer, api, context) => {
					for (const rule of answerRules) {
						const fired = await safely(rule, () => fires(rule, answer, api, context), context);
						if (fired === undefined) continue;
						if ("do" in rule.act) {
							const done = rule.act.do;
							await safely(rule, () => done(answer, api, context), context);
							await fired.note("done");
						} else if (fired.again) await fired.note("the answer stands, as the run went on once already");
						else {
							await fired.note("the run goes on");
							return { kind: "continue", continue: `A rule of the harness: ${rule.act.continue}` } as const;
						}
					}
					return undefined;
				},
			}),
		],
	});

	async function decide(rule: ToolRule, call: ToolHookCall, api: HookApi, context: Context): Promise<Decision> {
		const fired = await safely(rule, () => fires(rule, call, api, context), context);
		if (fired === undefined) return { pass: true };
		if ("arguments" in rule.act) {
			await fired.note("changed the call");
			return { arguments: rule.act.arguments(call) };
		}
		if (fired.again) {
			await fired.note("let pass, as it was refused once already");
			return { pass: true };
		}
		await fired.note("refused");
		return { block: fired.told === "" ? rule.act.refuse : `${rule.act.refuse}\n\n${fired.told}` };
	}

	/** A rule that fails lets the agent's work go on: its fault is reported. */
	async function safely<T>(rule: AnyRule, run: () => Promise<T>, context: Context): Promise<T | undefined> {
		try {
			return await run();
		} catch (error) {
			context.abortSignal?.throwIfAborted();
			reportError(`${plugin}: rule ${rule.name}`, error, context);
			return undefined;
		}
	}
}
