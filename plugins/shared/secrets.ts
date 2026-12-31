// What looks like a secret, by its form alone: masked wherever words of a chat go somewhere others read them, and in what
// agents get back from their tools (`ultimate.crew`).

const PATTERNS: readonly RegExp[] = [
	/\bsk-(?:ant-|proj-|or-)?[A-Za-z0-9_-]{20,}/g,
	/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/g,
	/\bgithub_pat_[A-Za-z0-9_]{40,}/g,
	/\btskey-[a-z]+-[A-Za-z0-9-]{16,}/g,
	/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
	/\bAIza[A-Za-z0-9_-]{35,}/g,
	/\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g,
	/\bnpm_[A-Za-z0-9]{36}\b/g,
	/\bglpat-[A-Za-z0-9_-]{20,}/g,
	/\bcfast_[A-Za-z0-9_-]{8,}/g,
	/\beyJ[A-Za-z0-9_-]{10,1000}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];
/**
 * A private key's block, to its end; where the text was cut, its lines of base64 and headers, indented too. Also with `\n`
 * written out, as in a JSON file. Masked only with a line of the key in it: code that looks for one names only the head.
 */
const PEM =
	/-----BEGIN ([A-Z ]*)PRIVATE KEY-----(?:[\s\S]{0,20000}?-----END \1PRIVATE KEY-----|(?:(?:\r?\n|\\r\\n|\\n)[ \t]*(?:[A-Za-z-]+: [^\r\n\\]*|[A-Za-z0-9+/=]+)?)*)/g;
/** Behind what says that a secret follows: a sign-in link's #, a user's name in an address. The words before it stay. */
const BEHIND: readonly RegExp[] = [
	/(\/sign-in[^\s"'<>#]{0,200}#)[A-Za-z0-9_.-]{16,}/g,
	/(:\/\/[^\s/:@"'<>]{1,100}:)[^\s/@"'<>]{6,200}(?=@)/g,
];
/**
 * A name that says a secret follows: an environment variable's, a key's or a header's (`GITHUB_TOKEN`, `client_secret`,
 * `CF-Access-Client-Id`, `X-Api-Key`), however long. Matched from its start only, and tested afterwards, so that a long
 * run of words with dashes is read once and takes no quadratic time.
 */
const NAME = "(?<![A-Za-z0-9_-])[A-Za-z0-9_-]+";
const SAYS_SECRET =
	/(?:api[_-]?key|secret|password|passwd|token|credential|private[_-]?key|access[_-]?key)$|(?:^|[_-])cf[_-]access[_-]/i;
/** What stands between a name and its value: `=`, `:`, a quote of the name, also written out (`\"`) as in JSON. */
const BETWEEN = `(?:\\\\?["'])?\\s*[=:]\\s*`;
/** A quoted value, whole up to its own quote, written out or not: `"Ab3!'x9…"`, `\"…\"`. */
const QUOTED = new RegExp(`(${NAME})(${BETWEEN}(\\\\?)(["']))((?:(?!\\3\\4)\\S)+?)(?=\\3\\4)`, "g");
/** A value without quotes: a run of the characters a key or token has. */
const PLAIN = new RegExp(
	`(?:(${NAME})(${BETWEEN})|(\\bauthorization${BETWEEN}(?:\\\\?["'])?(?:[A-Za-z]+\\s+)?|\\bbearer\\s+))([A-Za-z0-9+/_.~-]{8,}={0,2})`,
	"gi",
);
/**
 * Letters and digits both: a name in code (`token: sessionTokenOfTheOwner`, `secret: Uint8Array`) rarely has them; nor
 * a reference (`"$TOKEN"`, `"!pass show x"`, `` `${token}` ``).
 */
const looksRandom = (value: string) =>
	value.length >= 8 &&
	/\d/.test(value) &&
	/[A-Za-z]/.test(value) &&
	!/^[$!]|\$\{/.test(value) &&
	!/^(?:Big)?(?:Uint|Int|Float)\d+(?:Clamped)?Array\b/.test(value);
/** Code, not a value: a number (`1.234e-7`), a property read (`oauth2.accessToken`), a call (`keyOf2(provider)`). */
const isCode = (value: string, after: string | undefined) =>
	after === "(" ||
	!Number.isNaN(Number(value)) ||
	/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\.[a-z_$][\w$]*[A-Z][\w$]*$/.test(value);

/** Whether a value stored under the name `key` is a secret by that name, as `{ password: "…" }` in a script's value. */
export const secretByName = (key: string, value: string) =>
	SAYS_SECRET.test(key) && !/\s/.test(value) && looksRandom(value);

const REMOVED = "[removed: looked like a secret]";

/** `text` with each value that looks like a secret replaced by `mark` of it: by default a mark that says so. */
export function withoutSecrets(text: string, mark: (value: string) => string = () => REMOVED): string {
	let clean = text.replace(PEM, (all) =>
		/[A-Za-z0-9+/]{16,}/.test(all.slice(all.indexOf("KEY-----") + 8)) ? mark(all) : all,
	);
	for (const pattern of PATTERNS) clean = clean.replace(pattern, mark);
	for (const pattern of BEHIND)
		clean = clean.replace(pattern, (all: string, head: string) => head + mark(all.slice(head.length)));
	clean = clean.replace(QUOTED, (all, name: string, between: string, _slash, _quote, value: string) =>
		SAYS_SECRET.test(name) && looksRandom(value) ? name + between + mark(value) : all,
	);
	return clean.replace(
		PLAIN,
		(all, name: string | undefined, between: string, head: string, value: string, at: number, whole: string) => {
			const said = name === undefined ? head : name + between;
			if (name !== undefined && !SAYS_SECRET.test(name)) return all;
			return looksRandom(value) && !isCode(value, whole[at + all.length]) ? said + mark(value) : all;
		},
	);
}

/** How a masked value starts in what agents get back from their tools. */
export const MASK = "‹masked, ";

/** A value as agents get it shown: `‹masked, N chars›`. */
export const mark = (value: string) => `${MASK}${value.length} chars›`;

/** `text` with each value that looks like a secret shown as `‹masked, N chars›`: the agent can tell that one is there. */
export const masked = (text: string) => withoutSecrets(text, mark);
