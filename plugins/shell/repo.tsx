// The GitHub repository a project works in, the last row of its things: its name, a lock unless everybody may see it, who
// may, and the sign that it opens outside.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { GithubRepository } from "../branches/contract.ts";
import { lucide, Out } from "../shared/icons.tsx";
import { messages } from "./messages.ts";
import tree from "./tree.module.css";

const Lock = lucide("M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2m2 0V7a5 5 0 0 1 10 0v4");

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
			<svg aria-hidden="true" fill="currentColor" viewBox="0 0 16 16">
				<path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
			</svg>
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
