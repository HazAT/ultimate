/** Side chat uses dictation for the microphone and shortcut, read-aloud for playback, and page-agent for the `ui` tool. */
export const requires = ['dictation', 'read-aloud', 'page-agent']

/** A question card's Talk it through opens a side chat; without questions only that part is missing. */
export const wants = ['questions']
