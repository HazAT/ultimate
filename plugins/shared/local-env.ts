/** What would point git at another repository than the folder it runs in. */
const REPOSITORY_ENV = [
	"GIT_DIR",
	"GIT_COMMON_DIR",
	"GIT_WORK_TREE",
	"GIT_INDEX_FILE",
	"GIT_OBJECT_DIRECTORY",
	"GIT_ALTERNATE_OBJECT_DIRECTORIES",
	"GIT_NAMESPACE",
	"GIT_PREFIX",
	"GIT_CONFIG",
	"GIT_CONFIG_PARAMETERS",
	"GIT_CONFIG_COUNT",
];

/** The server's environment without what ties git to another repository. */
export function localEnv(): NodeJS.ProcessEnv {
	const env = { ...process.env };
	for (const name of REPOSITORY_ENV) delete env[name];
	return env;
}
