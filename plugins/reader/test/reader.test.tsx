// Reader mode on page stand-ins: a page drawn with the attributes of Pi Roam's own that the plugin goes by. What the CSS
// makes of the marks is tried in a real browser. No element is ever an operand of `assert.equal`: a miss makes Node inspect all
// that hangs on it, until the memory is gone.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import {
	allow,
	constant,
	BACKGROUND_CONTEXT as context,
	RequestInbox,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { DESKTOP, ids, PHONE, type Viewport } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, type StandIn } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor } from "@testing-library/dom";
import readerWeb from "../web.tsx";

const pi = ids.workspace("pi");
const session = ids.workspace("chat") as SessionId;
const other = ids.workspace("other") as SessionId;

let page: PageStandIns | undefined;
afterEach(async () => {
	const opened = page;
	page = undefined;
	await opened?.close(context);
});

/** An Inbox with a question of each session in `asking`. */
const inbox = (asking: readonly SessionId[]): StandIn => ({
	serve: (host) =>
		host.serve(
			RequestInbox,
			() => ({
				revision: constant("1"),
				count: async () => asking.length,
				page: async () => ({ rows: [] }),
				actionablePage: async () => ({ rows: asking.map(question) }),
			}),
			{ admit: () => constant(allow({})) },
		),
});

const question = (from: SessionId) =>
	({ request: `question-${from}`, conversation: { session: from, key: "1", entry: "7" } }) as never;

function Shell({ tab = "chat", trouble = false }: { readonly tab?: "chat" | "files"; readonly trouble?: boolean }) {
	return (
		<div id="root">
			<header data-part="bar" />
			<main data-part="main">
				<div hidden={tab !== "chat"} role="tabpanel">
					<section data-transcript="1">
						<div data-transcript-scroller="" />
					</section>
					<div data-part="dock">
						{trouble ? <div data-notice="negative">Not sent</div> : null}
						<textarea aria-label="Message" />
					</div>
				</div>
			</main>
		</div>
	);
}

async function open(options: { viewport?: Viewport; asking?: readonly SessionId[] } = {}): Promise<PageStandIns> {
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				children: [{ workspace: session, kind: SessionWorkspace.name, name: "Chat" }],
			},
			serve: [inbox(options.asking ?? [])],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "reader", facet: readerWeb }],
			address: `/w/${pi}/${session}`,
			viewport: options.viewport ?? PHONE,
		},
		context,
	);
	page.render(<Shell />);
	return page;
}

const mode = () => document.documentElement.getAttribute("data-ultimate-reader");
/** The parts of the page that stay: on the way to the conversation, or with an error in them. */
const staying = () =>
	[...document.querySelectorAll<HTMLElement>("[data-part]")]
		.filter((each) => each.matches("[data-ultimate-reader-way], [data-ultimate-reader-kept]"))
		.map((each) => each.dataset.part);

it("hides what is beside the conversation, and Back brings it back with the unsent message", async () => {
	const { screen, user, back, errors } = await open();
	const field = await screen.findByLabelText<HTMLTextAreaElement>("Message");
	await user.type(field, "Not sent yet");
	await user.click(await screen.findByRole("button", { name: "Reader mode" }));
	await screen.findByRole("button", { name: "Leave reader mode" });
	assert.equal(mode(), "all");
	assert.deepEqual(staying(), ["main"]);

	back();
	await screen.findByRole("button", { name: "Reader mode" });
	assert.equal(mode(), "shell");
	assert.ok(screen.getByLabelText("Message") === field, "the same field");
	assert.equal(field.value, "Not sent yet");

	await user.click(screen.getByRole("button", { name: "Reader mode" }));
	await user.click(await screen.findByRole("button", { name: "Leave reader mode" }));
	await waitFor(() => assert.equal(mode(), "shell"));
	assert.deepEqual(errors, []);
});

it("keeps the message box in sight once it says an error, and hides nothing without a conversation", async () => {
	const opened = await open();
	const { screen, user } = opened;
	await user.click(await screen.findByRole("button", { name: "Reader mode" }));
	await screen.findByRole("button", { name: "Leave reader mode" });
	opened.render(<Shell trouble />);
	await waitFor(() => assert.deepEqual(staying(), ["main", "dock"]));
	opened.render(<Shell tab="files" />);
	await waitFor(() => assert.ok(document.querySelector("[data-ultimate-reader-way]") === null));
	// Still the way out.
	await user.click(screen.getByRole("button", { name: "Leave reader mode" }));
	await waitFor(() => assert.ok(screen.queryByRole("button") === null));
	assert.deepEqual(opened.errors, []);
});

it("says that this session asks something or failed, not that another one does", async () => {
	const { screen, user, errors } = await open({ asking: [other, session] });
	await user.click(await screen.findByRole("button", { name: "Reader mode" }));
	await screen.findByRole("button", { name: "Question for you" });
	await page?.close(context);

	const second = await open({ asking: [other] });
	await second.user.click(await second.screen.findByRole("button", { name: "Reader mode" }));
	await second.screen.findByRole("button", { name: "Leave reader mode" });
	second.behavior.setFacts(session, { attention: "failed" });
	await second.screen.findByRole("button", { name: "Run failed" });
	assert.ok(second.screen.queryByRole("button", { name: "Question for you" }) === null);
	assert.deepEqual([...errors, ...second.errors], []);
});

it("offers nothing on a desktop", async () => {
	const { screen, errors } = await open({ viewport: DESKTOP });
	await screen.findByLabelText("Message");
	assert.ok(screen.queryByRole("button") === null);
	assert.equal(mode(), null);
	assert.deepEqual(errors, []);
});
