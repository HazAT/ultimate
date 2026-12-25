// Secrets are blanked before anything is sent. No list of patterns finds every one: a function is sent as little as it needs.

/** What stands in place of one. */
export const GONE = "[secret]";
const NAMES =
	"(?:password|passwd|passphrase|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|credentials?|(?<![a-zA-Z])(?:pass|pwd|pw|key|auth))";
/** A value: quoted, or up to the next space or mark. What only names a variable (`$TOKEN`) is none. */
const VALUE = `(?:\\$?"(?:\\\\[^]|[^"\\\\])*"?|\\$?'(?:\\\\[^]|[^'\\\\])*'?|\`(?:\\\\[^]|[^\`\\\\])*\`?|(?!\\$)(?:\\\\.|[^\\s"'\`,;&|)}\\\\])+)`;

const RULES: readonly (readonly [RegExp, string])[] = [
	[/-----BEGIN [^-\n]*KEY[^-\n]*-----[\s\S]*?(?:-----END [^-\n]*-----|$)/g, GONE],
	// A login in an address.
	[/(\b[a-z][\w+.-]{0,20}:\/\/)[^\s/@"'`]+@/gi, `$1${GONE}@`],
	[/\b(Bearer|Basic|Token)\s+(?!\$)[\w.~+/=-]{6,}/gi, `$1 ${GONE}`],
	[/(\bAuthorization["']?\s*[:=]\s*["'`]?)(?!\s|\$|(?:Bearer|Basic|Token)\b)[^\n"'`]+/gi, `$1${GONE}`],
	// Known kinds of keys.
	[/\b(?:sk|pk|rk)[-_][\w-]{12,}/g, GONE],
	[/\b(?:gh[pousr]_|github_pat_|glpat-|npm_|xox[abposr]-|hf_|tskey-|AKIA|ASIA|AIza|ya29\.)[\w-]{8,}/g, GONE],
	[/\beyJ[\w-]{8,}(?:\.[\w-]+){1,2}/g, GONE],
	// `"PASSWORD=…"`, quoted as a whole.
	[new RegExp(`(["'])([\\w-]{0,30}${NAMES}=)(?!\\$)(?:(?!\\1)[^\\n])*`, "gi"), `$1$2${GONE}`],
	// A value after a name that says so: `TOKEN=…`, `"apiKey": "…"`, `--password …`.
	[new RegExp(`(${NAMES}["']?\\s*[=:]\\s*)${VALUE}`, "gi"), `$1${GONE}`],
	[new RegExp(`((?<![\\w-])--?[\\w-]{0,30}?${NAMES}\\s+)(?!-)${VALUE}`, "gi"), `$1${GONE}`],
	[new RegExp(`(\\b\\w{0,30}pass=)${VALUE}`, "gi"), `$1${GONE}`],
	// Programs that take one without a name.
	[new RegExp(`(\\b(?:mysql|mysqldump|mysqladmin|mariadb)\\b[^\\n|;&]*?\\s-p)${VALUE}`, "g"), `$1${GONE}`],
	[new RegExp(`(\\bredis-cli\\b[^\\n|;&]*?\\s-a\\s*)${VALUE}`, "g"), `$1${GONE}`],
	[new RegExp(`(\\bopenssl\\b[^\\n|;&]*?\\s-(?:k|K|pass(?:in|out)?)\\s+)${VALUE}`, "g"), `$1${GONE}`],
	[new RegExp(`(\\b(?:docker|podman|helm\\s+registry)\\s+login\\b[^\\n|;&]*?\\s-p[\\s=]*)${VALUE}`, "g"), `$1${GONE}`],
	[new RegExp(`(\\b(?:zip|unzip)\\b[^\\n|;&]*?\\s-P\\s*)${VALUE}`, "g"), `$1${GONE}`],
	[new RegExp(`(\\bsshpass\\s+-p\\s*)${VALUE}`, "g"), `$1${GONE}`],
	[new RegExp(`(\\b(?:curl|wget)\\b[^\\n|;&]*?\\s(?:-u|--user)[\\s=]*)${VALUE}`, "g"), `$1${GONE}`],
	[
		/(\b(?:echo|printf)\s+)[^\n|]+(\|\s*(?:sudo\s+(?:-\w+\s+)*-\w*S|\S*(?:passwd|login|--password-stdin)))/g,
		`$1${GONE} $2`,
	],
	[/(\b(?:echo|printf)\s+)[^\n|]+(\|[^\n|]*--password-stdin)/g, `$1${GONE} $2`],
	// Long runs of letters and digits together: a key nobody named, or a whole commit id.
	[/(?<![\w/.-])(?=[\w+=-]*\d)(?=[\w+=-]*[a-zA-Z])[A-Za-z0-9_+=]{32,}(?![\w/.-])/g, GONE],
];

/** `text` with what looks like a secret blanked. */
export const mask = (text: string): string => RULES.reduce((now, [rule, to]) => now.replace(rule, to), text);
