// The sign-ins a lab with `--real` uses, each refused with its fix when it can't be. `sign-ins codex <file>` prints the
// Codex CLI's token for the lab's `openai-codex` provider, which runs it once per request, so that it lies nowhere in
// the lab. The Radius API key goes into the lab's own Secrets instead (`world.mjs`, `realFunctions`).
import { readFileSync, statSync } from "node:fs";

/**
 * The access token of the Codex CLI's ChatGPT sign-in in `file`. It only reads the file: a refresh would use up the
 * refresh token, which belongs to the Codex CLI and signs it out.
 */
export function codexToken(file) {
	const token = JSON.parse(readFileSync(file, "utf8")).tokens?.access_token;
	if (typeof token !== "string") throw new Error(`${file} holds no ChatGPT sign-in: run \`codex login\``);
	const { exp } = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
	if (exp * 1000 < Date.now() + 10 * 60_000)
		throw new Error(`the Codex CLI's token in ${file} has expired: run \`codex exec 'say hi'\` once, which refreshes it, then try again`);
	return token;
}

/** The Radius API key in `file`, which only its user may read. */
export function radiusKey(file) {
	const fix = `create a Radius API key with the scope inference and save it to ${file}, readable only by you (scripts/README.md, "A real model")`;
	let mode;
	try {
		mode = statSync(file).mode;
	} catch (error) {
		if (error.code === "ENOENT") throw new Error(`no Radius API key for labs: ${fix}`);
		throw error;
	}
	if ((mode & 0o077) !== 0) throw new Error(`${file} may be read by others: \`chmod 600 ${file}\``);
	const key = readFileSync(file, "utf8").trim();
	if (key === "") throw new Error(`${file} is empty: ${fix}`);
	return key;
}

if (import.meta.main) {
	const [kind, file] = process.argv.slice(2);
	try {
		if (kind !== "codex") throw new Error("sign-ins codex <file>");
		process.stdout.write(codexToken(file));
	} catch (error) {
		console.error(error.message);
		process.exit(1);
	}
}
