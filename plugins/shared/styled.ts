/** Gives the page `rules` until the answer is called. It takes no style element, only sheets a script made. */
export function styled(rules: string): () => void {
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(rules);
	document.adoptedStyleSheets.push(sheet);
	return () => {
		document.adoptedStyleSheets = document.adoptedStyleSheets.filter((each) => each !== sheet);
	};
}
