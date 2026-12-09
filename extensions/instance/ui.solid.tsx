/**
 * Instance's preview frame for other extensions' browser code: the running previews, the URL a preview frames at on
 * this page, showing one in the frame below the title bar, and that frame's element.
 */
import {
  getFrame,
  getPreviews,
  getShown,
  previewFrameUrl,
  show,
  subscribe,
} from './previews.web.ts'

/** The URL `preview` frames at on this page (loopback, or its tailnet URL on the host's tailnet page), else undefined. */
export { previewFrameUrl }
/** `showPreview(preview, url?)` frames `preview` (at `url`, default its frame URL); `showPreview(undefined)` closes it. */
export { show as showPreview }
/** The previews this page knows (running or stopped), polled every 5 s; undefined before the first answer. */
export { getPreviews as previews }
/** The preview shown in the frame now, with the URL it was framed at. */
export { getShown as shownPreview }
/** The frame's iframe element while a preview is shown, to talk to the page inside it. */
export { getFrame as previewFrame }
/** `onPreviewsChange(listener)` hears every change of the three above; returns the unsubscribe. */
export { subscribe as onPreviewsChange }
