// The way back of the one command: `ultimate undo --all` takes off Pi Roam only where this command installed it, and an install cut off
// after Pi Roam came is taken off too. On a made-up machine: pi.dev's installer and `ultimate.mjs` are stand-ins that note what they
// were asked, the release a commit of a repository in a temporary folder; `check.sh` runs it.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";

/** pi.dev's installer: puts its command in place, or takes it off. */
const INSTALLER = `#!/bin/sh
echo "installer $*" >>"$FAKE/asked"
case " $* " in
*" --uninstall "*) rm -f "$HOME/.local/bin/pi-roam" ;;
*) mkdir -p "$HOME/.local/bin" && printf '#!/bin/sh\\n' >"$HOME/.local/bin/pi-roam" && chmod +x "$HOME/.local/bin/pi-roam" ;;
esac
[ ! -e "$FAKE/fails" ] || exit 1
`;
/** `ultimate.mjs`: notes how it was asked. */
const ULTIMATE = `import { appendFileSync } from "node:fs";
appendFileSync(process.env.FAKE + "/asked", \`ultimate \${process.argv.slice(2).join(" ")}\\n\`.replace(/ \\n$/, "\\n"));
`;

let fake;
let env;
const folder = () => join(fake, "home/.local/share/ultimate-roam");
const write = (path, text) => {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text);
};
function ultimate(...args) {
	const { status, stdout, stderr } = spawnSync("sh", [join(import.meta.dirname, "ultimate"), ...args], { env, encoding: "utf8" });
	return { code: status, said: `${stdout}${stderr}` };
}
const asked = () => (existsSync(join(fake, "asked")) ? readFileSync(join(fake, "asked"), "utf8").trim().split("\n") : []);

beforeEach(() => {
	fake = mkdtempSync(join(tmpdir(), "ultimate-test-"));
	env = {
		FAKE: fake,
		HOME: join(fake, "home"),
		PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
		ULTIMATE_FROM: `file://${fake}/origin.git`,
		ULTIMATE_PI_INSTALLER: `file://${fake}/install.sh`,
		PI_INSTALLER_DL_BASE: `file://${fake}/dl`,
		GIT_AUTHOR_NAME: "test",
		GIT_AUTHOR_EMAIL: "test@example.invalid",
		GIT_COMMITTER_NAME: "test",
		GIT_COMMITTER_EMAIL: "test@example.invalid",
		// Nothing to ask: git knows who commits, and the answer on starting with the computer is given.
		GIT_CONFIG_GLOBAL: join(fake, "gitconfig"),
		ULTIMATE_AT_BOOT: "no",
	};
	write(join(fake, "gitconfig"), "[user]\n\tname = test\n\temail = test@example.invalid\n");
	write(join(fake, "install.sh"), INSTALLER);
	const source = join(fake, "source");
	write(join(source, "ultimate.mjs"), ULTIMATE);
	write(join(source, "release.json"), '{\n\t"version": "2026.1.0",\n\t"releases": []\n}\n');
	write(join(source, "plugins/one/plugin.json"), "{}");
	const git = (...args) => execFileSync("git", ["-C", source, ...args], { env: { ...process.env, ...env } });
	execFileSync("git", ["init", "--quiet", "--bare", join(fake, "origin.git")]);
	git("init", "--quiet", "--initial-branch", "roam-release");
	git("add", "--all");
	git("commit", "--quiet", "--message", "Ultimate 2026.1.0");
	git("push", "--quiet", join(fake, "origin.git"), "HEAD:roam-release");
});
afterEach(() => rmSync(fake, { recursive: true, force: true }));

it("installs Pi Roam where it is missing, and `undo --all` takes it off with Ultimate", () => {
	const installed = ultimate();
	assert.equal(installed.code, 0, installed.said);
	assert.match(installed.said, /This installs[^]*Pi Roam, the newest of pi\.dev[^]*Ultimate 2026\.1\.0: its 1 plugins[^]*undo --all/);
	assert.deepEqual(asked(), ["installer --yes", "ultimate"]);
	// Again: Pi Roam is only checked now.
	assert.equal(ultimate().code, 0);
	assert.deepEqual(asked().slice(2), ["ultimate"]);

	const undone = ultimate("undo", "--all");
	assert.equal(undone.code, 0, undone.said);
	assert.deepEqual(asked().slice(3), ["ultimate undo --all", "installer --uninstall --yes"]);
	assert.equal(existsSync(join(fake, "home/.local/bin/pi-roam")), false);
	assert.equal(existsSync(folder()), false);
});

it("leaves a Pi Roam it didn't install, and takes off one whose install was cut off", () => {
	execFileSync("sh", [join(fake, "install.sh")], { env });
	rmSync(join(fake, "asked"));
	assert.equal(ultimate().code, 0);
	const undone = ultimate("undo", "--all");
	assert.equal(undone.code, 0, undone.said);
	assert.match(undone.said, /Pi Roam stays: this command didn't install it/);
	assert.deepEqual(asked(), ["ultimate", "ultimate undo --all"]);
	assert.equal(existsSync(join(fake, "home/.local/bin/pi-roam")), true);

	rmSync(join(fake, "home"), { recursive: true });
	rmSync(join(fake, "asked"));
	write(join(fake, "fails"), "");
	const cut = ultimate();
	assert.equal(cut.code, 1);
	assert.match(cut.said, /pi\.dev's installer failed/);
	rmSync(join(fake, "fails"));
	assert.equal(ultimate("undo", "--all").code, 0);
	assert.deepEqual(asked(), ["installer --yes", "ultimate undo --all", "installer --uninstall --yes"]);
	assert.equal(existsSync(folder()), false);
});
