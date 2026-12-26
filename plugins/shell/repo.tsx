// The GitHub repository a project works in, the last row of its things: its name, a lock unless everybody may see it, who
// may, and the sign that it opens outside.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { GithubRepository } from "../branches/contract.ts";
import { lucide, Out } from "../shared/icons.tsx";
import { even } from "./even.tsx";
import { messages } from "./messages.ts";
import tree from "./tree.module.css";

const Lock = lucide("M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2m2 0V7a5 5 0 0 1 10 0v4");

// Drawn in lines, as the signs above it: GitHub's own mark is a full disc and looks larger.
const Github = even(
	lucide(
		"M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.4 5.4 0 0 0 4 9c0 3.5 3 5.5 6 5.5a4.8 4.8 0 0 0-1 3.5v4M9 18c-4.51 2-5-2-7-2",
	),
);

export function Repo({ name, visibility }: GithubRepository) {
	const { t } = useMessages(messages);
	const [owner, repository] = name.split("/");
	const opens = t("onGithub", name);
	return (
		<a
			aria-label={visibility === "" ? opens : `${opens}, ${t(visibility)}`}
			className={tree.repo}
			data-ultimate-repo={name}
			href={`https://github.com/${name}`}
			rel="noreferrer"
			target="_blank"
			title={opens}
		>
			<span className={tree.repoSign}>
				<Github />
			</span>
			<span className={tree.repoName}>
				<span>{owner}/</span>
				<span>{repository}</span>
			</span>
			<span className={tree.repoEnd}>
				{visibility === "private" || visibility === "internal" ? <Lock /> : null}
				{visibility === "" ? null : <span>{t(visibility)}</span>}
				<Out />
			</span>
		</a>
	);
}
