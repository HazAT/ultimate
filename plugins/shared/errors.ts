// Catching only the error that is expected: what `plugins/lint/` asks for instead of an empty value or an empty catch.

/** The code a failed system call gives its error (`ENOENT`); `undefined` for any other error. */
export const codeOf = (error: unknown): string | undefined =>
	error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : undefined;

/** The file or folder isn't there. */
export const isMissing = (error: unknown) => codeOf(error) === "ENOENT";

/** The process has ended. */
export const isGone = (error: unknown) => codeOf(error) === "ESRCH";

/** For `.catch`: `undefined` for an error one of `expected` knows, any other thrown on. */
export const ignoring =
	(...expected: ((error: unknown) => boolean)[]) =>
	(error: unknown): undefined => {
		if (expected.some((is) => is(error))) return undefined;
		throw error;
	};

/** For `.catch` of a wait that ends with `context`: that end is no error, any other is thrown on. */
export const unlessEnded =
	(context: { readonly abortSignal?: AbortSignal | undefined }) =>
	(error: unknown): undefined => {
		if (context.abortSignal?.aborted) return undefined;
		throw error;
	};

/** `work` once it has ended, however: for work whose failure reaches somebody by another way, as whoever awaits it. */
export const settled = (work: Promise<unknown>): Promise<void> =>
	work.then(
		() => undefined,
		() => undefined,
	);
