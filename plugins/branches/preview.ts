// The way to a branch's preview: `GET /x/ultimate.branches/preview/<port>/<id>` leads on to the page of that id on this
// Pi's own host name, or says that it has ended. The preview decides itself who gets in (this repository's `lab preview`).
import { readFile } from "node:fs/promises";
import { pluginFile } from "@earendil-works/chord/plugins";
import { contribute, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { Http, type HttpRequest, type HttpResponse } from "@earendil-works/pi-roam/v1/server";
import { messages } from "./messages.ts";
import { branchesPlugin } from "./plugin.ts";
import { PREVIEW_FONT, previewPage } from "./preview-page.ts";

/** The ports previews listen on: anyone may ask, so nothing else on this machine is asked for them. */
const isPreviewPort = (port: number) => port >= 4850 && port < 4900;

export function servePreview(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, branchesPlugin.id("preview"), (self) => {
		// Public: a link opened from a chat brings no sign-in, and the answer tells only whether there is such a preview.
		self.contribute(Http, {
			routes: { "GET /x/ultimate.branches/preview/:port/:id": { handler: lead, public: true } },
		});
	});
}

async function lead(request: HttpRequest): Promise<HttpResponse> {
	const { port = "", id = "" } = request.params;
	if (!isPreviewPort(Number(port)) || !/^\w+$/.test(id)) return { kind: "error", status: 404 };
	const to = `https://${new URL(request.origin).hostname}:${Number(port)}/preview/${id}`;
	// biome-ignore lint/plugin/empty-fallback: a preview that doesn't answer is not up, which the page below says.
	const answer = await fetch(to, { method: "HEAD", signal: AbortSignal.timeout(5000) }).catch(() => undefined);
	if (answer?.ok) return { kind: "redirect", to };
	const page = previewPage({
		lang: "en",
		title: messages("previewEnded"),
		body: `<p>${messages("previewAgain")}</p>`,
		font: await readFile(pluginFile(PREVIEW_FONT)),
	});
	return { kind: "html", status: 410, ...page };
}
