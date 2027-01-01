// Elanor's composer keeps its text in a hidden, controlled `<textarea>` for forms. On each keystroke React then writes its
// `defaultValue` too, which replaces the textarea's text child, and with the page's `:has()` rules the browser restyles the
// whole page: about 50 ms a key in a long chat. Its `.value`, which forms and Elanor read, is written as before. Only that
// textarea, and only once it is on the page: the first write, before React places it, still sets what a form reset gives.
// Goes once Elanor renders that textarea uncontrolled.

/** Whether this page's textareas skip the write already: one for all copies of this file, across loads. */
const SKIPPED = Symbol.for("ultimate.form-value-default");

/** Elanor's CSS-module class of the composer's hidden form value. */
const FORM_VALUE = /(^|\s)composer-module_formValue/;

export function skipFormValueDefault(): void {
	const shared = globalThis as { [SKIPPED]?: true };
	if (shared[SKIPPED]) return;
	const own = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "defaultValue");
	if (!own?.set || !own.get)
		throw new Error("This browser's textareas have no defaultValue setter: remove form-value.ts's call.");
	const set = own.set;
	Object.defineProperty(HTMLTextAreaElement.prototype, "defaultValue", {
		...own,
		set(this: HTMLTextAreaElement, value: string) {
			if (this.isConnected && FORM_VALUE.test(this.className)) return;
			set.call(this, value);
		},
	});
	shared[SKIPPED] = true;
}
