// What a model may be sent of a command or a script: no contents of files, and no secret that can be told.
import assert from "node:assert/strict";
import { it } from "node:test";
import { cutCommand, cutScript } from "../cut.ts";
import { mask } from "../mask.ts";

/** Stands for a file's contents, wherever they are carried. */
const BODY = "CONTENT one\nCONTENT two\n";

/** `cut` has nothing of a body and all of `kept`. */
function holds(cut: string, ...kept: string[]) {
	assert.ok(!cut.includes("CONTENT"), cut);
	for (const words of kept) assert.ok(cut.includes(words), `${words} in: ${cut}`);
}

it("cuts the bodies of heredocs, whatever their marker", () => {
	assert.equal(cutCommand(`cat > a.txt <<'E'\n${BODY}E\nls`), "cat > a.txt <<'E'\n[2 lines]\nE\nls");
	holds(cutCommand(`cat > a.txt <<E\n${BODY}E\ncat > b.txt <<"F"\n${BODY}F\nls b`), "a.txt", "b.txt", "ls b");
	holds(cutCommand(`cat > a <<E > c && cat <<\\F\n${BODY}E\n${BODY}F\nls`), "cat > a", "&& cat", "ls");
	holds(cutCommand(`cat <<-E > a.txt\n\t${BODY}\tE\nls`), "a.txt", "ls");
	holds(cutCommand(`for f in a b; do python3 - <<'E' "$f"\n${BODY}E\ndone; ls`), "for f in", "python3", "ls");
	holds(cutCommand(`x=$(cat <<'E'\n${BODY}E\n); ls`), "ls");
	holds(cutCommand(`cat > a.txt <<'E'\nit's "CONTENT\nE\nls`), "a.txt", "ls");
});

it("cuts long quoted texts, and a file written in many short ones", () => {
	const long = "CONTENT ".repeat(20);
	holds(cutCommand(`tool -c "${BODY}" --flag 'short one'`), "tool -c", "--flag 'short one'");
	holds(cutCommand(`git commit -m '${long}' && ls`), "git commit -m", "ls");
	holds(cutCommand(`cat <<< "${long}" > a.txt`), "a.txt");
	holds(cutCommand(`printf '%s\\n' $'CONTENT\\n${long}' > a.txt`), "a.txt");
	holds(cutCommand(`printf '%s\\n' ${"'CONTENT line' ".repeat(12)}> a.txt`), "a.txt");
	const echoes = Array.from({ length: 40 }, (_, at) => `echo "a line, number ${at}"`).join("; ");
	assert.ok(!cutCommand(`{ ${echoes}; } > a.txt`).includes("number 39"));
});

it("cuts what is written, however short", () => {
	holds(cutCommand(`printf '%s\\n' 'CONTENT' > a.txt; wc -c a.txt`), "printf", "> a.txt", "wc -c a.txt");
	holds(cutCommand(`echo CONTENT and "CONTENT $x" >> a.txt && ls`), "echo", ">> a.txt", "ls");
	holds(cutCommand(`{ echo CONTENT; /bin/echo -n 'CONTENT'; } | tee a.txt`), "tee a.txt");
	holds(cutCommand(`echo "CONTENT $(git log | wc -l) CONTENT" > a.txt`), "git log | wc -l", "a.txt");
	holds(cutCommand(`tee a.txt <<< CONTENT; tee b.txt <<< "CONTENT"`), "a.txt", "b.txt");
	holds(cutCommand(`timeout 5 echo CONTENT > a.txt; sudo -u ann python3 -c "CONTENT"`), "a.txt", "python3 -c");
	holds(cutCommand(`sed -i 's/a/CONTENT/' a.txt && sed -n '1,40p' a.txt`), "sed -i", "sed -n '1,40p' a.txt");
	holds(cutCommand(`python3 -c 'open("a").write("CONTENT")'`), "python3 -c");
	holds(
		cutScript(
			`await tools.write({ path: "a.txt", content: "CONTENT" }); return await tools.read({ path: "b.txt" });`,
		),
		'"a.txt"',
		'"b.txt"',
	);
	holds(cutScript(`const text = "CONTENT"; await tools.write({ path: "a.txt", content: text });`), '"a.txt"');
});

it("reads into commands in quotes, and cuts there too", () => {
	const inner = `git log --oneline --since=yesterday | grep -c "fix" && cat > a.txt <<E\n${BODY}E\nls -la /some/long/folder/of/it`;
	holds(cutCommand(`ssh host '${inner}'`), "ssh host 'git log", "a.txt", "ls -la");
	holds(cutCommand(`bash -lc "echo \\"${"CONTENT ".repeat(20)}\\" > a.txt; ls b.txt"`), "a.txt", "ls b.txt");
	holds(
		cutCommand(
			`echo "$(git log --oneline --since=yesterday --until=today main | wc -l) of ${"CONTENT ".repeat(20)}"`,
		),
		"git log",
		"wc -l",
	);
	holds(cutCommand(`x="a $(cat <<'E'\n${BODY}E\n) b"; ls`), "cat", "ls");
	assert.ok(!cutCommand(`ssh host "echo 'CONTENT\nCONTENT"`).includes("CONTENT\n"));
});

it("cuts what it can't read from the first place a text could begin", () => {
	holds(cutCommand(`cat > a.txt <<'E'\n${BODY}`), "cat > a.txt");
	holds(cutCommand(`echo "CONTENT and no end`), "echo");
	holds(cutCommand(`cat > a.txt <<'E'\n${"CONTENT\n".repeat(2_000)}E`), "cat > a.txt");
	holds(cutScript("const a = `CONTENT"), "const a =");
	holds(cutScript(`const a = 1; ) "CONTENT"`), "const a = 1");
});

it("cuts what a script writes, and keeps how it works", () => {
	const write = `await tools.write({ path: "a.ts", content: \`${BODY}\${name} \${ {a: \`CONTENT\`}.a } CONTENT\` });`;
	holds(cutScript(`const name = "x";\n${write}\nreturn await tools.read({ path: "b.ts" });`), '"a.ts"', '"b.ts"');
	const edits = `edits: [{ oldText: "${"CONTENT ".repeat(20)}", newText: 'CONTENT\\n${"CONTENT ".repeat(20)}' }]`;
	holds(cutScript(`await tools.edit({ path: "a.ts", ${edits} })`), "tools.edit", '"a.ts"');
	holds(cutScript(`const lines = [${'"CONTENT line", '.repeat(12)}].join("\\n");`), "const lines");
	holds(cutScript(`const re = /["\`]/g; const a = \`${BODY}\`; // it's\nreturn a;`), "return a");
	holds(cutScript(`const q = "a" + /\\/['"]/.source; const a = '${"CONTENT ".repeat(20)}'; return 1 / 2`), "1 / 2");
});

it("cuts where a slash could be a pattern or a division", () => {
	const long = `"${"CONTENT ".repeat(20)}"`;
	const slashes = [
		"const x = 1\n/ L / 2",
		"let x = 1; x++ / L",
		"const x = 1; // (\n x / L",
		"if (a) /['\"]/.test(L)",
		"const x = {} / L / 2",
	];
	for (const code of [...slashes, "const x = a.return / L / 2", "return /* c */ /['\"]/.test(L)"]) {
		const cut = cutScript(`${code.replace("L", long)}; return 1;`);
		assert.ok(!cut.includes("CONTENT CONTENT"), cut);
	}
});

it("cuts a script's commands as commands", () => {
	const script = `return await tools.bash({ command: \`cd \${dir} && cat > a.txt <<'E'\n${BODY}E\ngit status --short && npm run a-rather-long-name-of-a-script -- --with-a-flag\` });`;
	holds(cutScript(script), "a.txt", "git status --short", "--with-a-flag");
	holds(cutScript(`await tools.bash({ command: "cat > a.txt <<'E'\\nCONTENT\\nE\\nls" })`), "a.txt", "ls");
	holds(cutScript(`await tools.bash({ command: \`echo '\${"CONTENT".repeat(3)}' > a.txt\` })`), "a.txt");
});

it("blanks secrets", () => {
	const gone = [
		"export API_KEY=Zq81hunter",
		"PGPASS=Zq81hunter psql",
		'export "PASSWORD=correct horse Zq81 staple"; npm test',
		"PASSWORD=$'Zq81hunter' npm test",
		'const password = "fake\\"Zq81hunter";',
		"password: 'fake\\'Zq81hunter'",
		"curl -H 'Authorization: Zq81hunter' https://a.example",
		'headers: { "Authorization": "Zq81hunter" }',
		'TOKEN="Zq81 hunter" npm publish',
		"curl -H 'Authorization: Bearer Zq81hunter' https://a.example",
		"curl -u ann:Zq81hunter https://a.example",
		"git clone https://ann:Zq81hunter@a.example/x.git",
		"tool --password Zq81hunter --verbose",
		"mysql -u root -pZq81hunter shop",
		"sshpass -p Zq81hunter ssh a",
		"redis-cli -h cache -a Zq81hunter ping",
		"openssl enc -aes-256-cbc -k Zq81hunter -in a -out b",
		"openssl rsa -in a.pem -passin pass:Zq81hunter -out b.pem",
		"docker login -u bob -p Zq81hunter registry.example.com",
		"podman login -p 'Zq81 hunter' registry.example.com",
		"helm registry login -u bob -p Zq81hunter registry.example.com",
		"zip -r -P Zq81hunter out.zip dist",
		"unzip -P Zq81hunter out.zip",
		"echo Zq81hunter | sudo -S ls",
		"echo Zq81hunter | docker login -u ann --password-stdin",
		'const x = { apiKey: "Zq81hunter" }',
		"sk-ant-Zq81hunterZq81hunter",
		"ghp_Zq81hunterZq81hunterZq81",
		"AKIAZQ81HUNTERZQ81HU Zq81hunterZq81hunterZq81hunterZq81hunter",
		"-----BEGIN OPENSSH PRIVATE KEY-----\nZq81hunter\n-----END OPENSSH PRIVATE KEY-----",
	];
	for (const text of gone) assert.doesNotMatch(mask(text), /Zq81|ZQ81/, mask(text));
	const kept = [
		"grep -rn 'token' src/tokens.ts | head -20",
		"git show fd1e461 --stat",
		'curl -H "Authorization: Bearer $TOKEN" https://a.example/v1',
		"npm test -- --test-timeout=120000 crew/test/families.test.ts",
		"mkdir -p a/b && ls -la plugins/node_modules",
		"docker run -p 8080:80 -a stdout nginx && docker login registry.example.com && mkdir -p out",
		"redis-cli -h cache ping | grep -a PONG && zip -r out.zip dist && cp -P a b",
		"openssl x509 -in a.pem -noout -dates; curl -k https://a.example",
	];
	for (const text of kept) assert.equal(mask(text), text);
});
