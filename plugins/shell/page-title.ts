// The browser tab's name: the project the page is in, before Ultimate's, so that two tabs are told apart.
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { usePageView } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect } from "react";

export function PageTitle() {
	const page = usePageView();
	const path = page.kind === "app" || page.kind === "target" ? page.path : [];
	const project = path.find(({ kind }) => kind === Project.name)?.name;
	const title = project === undefined || project === "Ultimate" ? "Ultimate" : `${project} · Ultimate`;
	const isLoading = page.kind === "loading";
	useLayoutEffect(() => {
		// While the next page loads the one before still shows.
		if (!isLoading) document.title = title;
	}, [title, isLoading]);
	return null;
}
