// Makes `xterm.js` from the npm packages @xterm/xterm and @xterm/addon-fit, unpacked into the two folders named:
// node make.mjs <xterm>/package <addon-fit>/package. What it changes, and why, is in README.md.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [, , xterm, fit] = process.argv;
const swap = (text, from, to, times) => {
	const parts = text.split(from);
	if (parts.length !== times + 1) throw new Error(`${from}: found ${parts.length - 1} times, not ${times}`);
	return parts.join(to);
};
const wrap = (path, name) => {
	const text = readFileSync(path, "utf8").replace(/\n\/\/# sourceMappingURL=.*\s*$/, "\n");
	const found = new RegExp(`export\\{(\\w+) as ${name}\\};`).exec(text);
	if (found === null || text.split("export{").length !== 2) throw new Error(`${path}: no single export of ${name}`);
	return `(()=>{${text.replace(found[0], `return{${name}:${found[1]}};`)}})()`;
};
let terminal = wrap(join(xterm, "lib/xterm.mjs"), "Terminal");
terminal = swap(terminal, 'n.mainDocument.createElement("style")', "ultimateStyle(n.mainDocument)", 1);
terminal = swap(terminal, 'this._document.createElement("style")', "ultimateStyle(this._document)", 2);
terminal = swap(terminal, 't.setAttribute("style",`${t.getAttribute("style")||""}${e};`)', "t.style.cssText+=`${e};`", 1);
const style = `const ultimateStyle=(document)=>{
	const element=document.createElement("span"),sheet=new CSSStyleSheet(),remove=element.remove.bind(element);
	element.hidden=true;
	document.adoptedStyleSheets.push(sheet);
	Object.defineProperty(element,"textContent",{set:(text)=>sheet.replaceSync(text)});
	element.remove=()=>{document.adoptedStyleSheets=document.adoptedStyleSheets.filter((each)=>each!==sheet);remove()};
	return element;
};`;
const at = import.meta.dirname;
writeFileSync(
	join(at, "xterm.js"),
	`/* xterm.js 6.0.0 and its fit addon 0.11.0, MIT, changed by make.mjs: LICENSE and README.md beside this file. */
${style}
export const xterm=()=>({...${terminal},...${wrap(join(fit, "lib/addon-fit.mjs"), "FitAddon")}});
`,
);
writeFileSync(join(at, "xterm.css"), readFileSync(join(xterm, "css/xterm.css"), "utf8"));
writeFileSync(join(at, "LICENSE"), readFileSync(join(xterm, "LICENSE"), "utf8"));
