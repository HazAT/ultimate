// The list of what scripts can call (Pi Roam's section `codemode`) without the namespaces that only say what agents get at a
// place: hardly anyone needs them, and one line says how to find them. It goes by the names at the start of its lines; if
// Pi Roam writes them another way, the list is whole again.

const SWITCHES = [
	"pi__control__tools",
	"pi__harness__codemode",
	"pi__harness__places",
	"pi__mcp__files",
	"pi__prompt__agents_files",
	"pi__prompt__instructions",
	"pi__prompt__skills",
	"pi__prompt__templates",
	"pi__public_address__address",
	"pi__sessions__defaults",
	"pi__tools__coding",
	"ultimate__agent__feedback",
	"ultimate__ask__tools",
	"ultimate__unread__tools",
];

export function withoutSwitches(text: string): string {
	const lines = text.split("\n");
	const left = lines.filter((line) => !SWITCHES.some((name) => line.startsWith(`- ${name}: `)));
	if (left.length === lines.length) return text;
	const more =
		"More namespaces only change what agents get at a place (tools, skills, prompts, defaults): find them with api({ query }).";
	return [...left, more].join("\n");
}
