// codex-token <auth.json>: prints the access token of the Codex CLI's ChatGPT sign-in, for a lab's `openai-codex`
// provider (`lab up --real`), which runs this once per request. It only reads the file: a refresh would use up the
// refresh token, which belongs to the Codex CLI and signs it out. An expired token is refused with its fix.
import { readFileSync } from "node:fs";

/** The token in `file`, or an error that names the fix; never the token's text in it. */
export function codexToken(file) {
	const token = JSON.parse(readFileSync(file, "utf8")).tokens?.access_token;
	if (typeof token !== "string") throw new Error(`${file} holds no ChatGPT sign-in: run \`codex login\``);
	const { exp } = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
	if (exp * 1000 < Date.now() + 10 * 60_000)
		throw new Error(`the Codex CLI's token in ${file} has expired: run \`codex exec 'say hi'\` once, which refreshes it, then try again`);
	return token;
}

if (import.meta.main) {
	try {
		process.stdout.write(codexToken(process.argv[2]));
	} catch (error) {
		console.error(error.message);
		process.exit(1);
	}
}
