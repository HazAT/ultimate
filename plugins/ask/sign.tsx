// A number or a letter in its box.
import styles from "./ask.module.css";

/** Stands in the middle by what is drawn of it, not by its font's line: "a" is lower than "b", and "g" reaches below. Not for a key
 * between words, as in the card's foot: that shares their line. */
export const Sign = ({ children }: { readonly children: string }) => (
	<span
		className={styles.sign}
		data-below={/^[gjpqy]$/.test(children) ? "" : undefined}
		data-low={/^[acegm-suvwxyz]$/.test(children) ? "" : undefined}
	>
		{children}
	</span>
);
