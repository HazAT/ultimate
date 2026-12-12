/** The edit tool's diff renderer, unified patch parser and commit event for other extensions' browser code. */
export { Diff } from './diff.solid.tsx'
export { parsePatch } from './diff.web.ts'
/** Links to the user's editor (`editor.openUrl`): `useEditorHref(cwd)` gives `(path, line?) => href`, undefined while off. */
export { EditorLink, useEditorHref } from './editor.solid.tsx'
/** The durable event each commit made through the bash tool records. */
export { Committed } from './refs.ts'
