// What looks like a secret, by its form alone: masked wherever words of a chat go somewhere others read them.

const PATTERNS: readonly RegExp[] = [
	/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
	/\bsk-(?:ant-|proj-|or-)?[A-Za-z0-9_-]{20,}/g,
	/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/g,
	/\bgithub_pat_[A-Za-z0-9_]{40,}/g,
	/\btskey-[a-z]+-[A-Za-z0-9-]{16,}/g,
	/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
	/\bAIza[A-Za-z0-9_-]{35}/g,
	/\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g,
	/\bnpm_[A-Za-z0-9]{36}\b/g,
	/\beyJ[A-Za-z0-9_-]{10,1000}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];
/** Behind what says that a secret follows: a sign-in link's #, a user's name in an address. The words before it stay. */
const BEHIND: readonly RegExp[] = [
	/(\/sign-in[^\s"'<>#]{0,200}#)[A-Za-z0-9_.-]{16,}/g,
	/(:\/\/[^\s/:@"'<>]{1,100}:)[^\s/@"'<>]{6,200}(?=@)/g,
];
/** A long value right behind a name or a header that says what it is. */
const NAMED =
	/((?:\b[A-Za-z_]*(?:api_?key|secret|password|passwd|token)["']?\s*[=:]\s*["']?)|\b[Bb]earer\s+)([A-Za-z0-9+/_.~-]{20,}={0,2})/gi;
/** Letters and digits both: a name in code (`token: sessionTokenOfTheOwner`) rarely has them. */
const looksRandom = (value: string) => /\d/.test(value) && /[A-Za-z]/.test(value);

const REMOVED = "[removed: looked like a secret]";

/** `text` with each value that looks like a secret replaced by a mark that says so. */
export function withoutSecrets(text: string): string {
	let clean = text;
	for (const pattern of PATTERNS) clean = clean.replace(pattern, REMOVED);
	for (const pattern of BEHIND) clean = clean.replace(pattern, `$1${REMOVED}`);
	return clean.replace(NAMED, (all, head: string, value: string) => (looksRandom(value) ? head + REMOVED : all));
}
