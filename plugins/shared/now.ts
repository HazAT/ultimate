// The time on the page, for words such as "3 minutes ago".
import { useEffect, useState } from "react";

/** The time, again each minute. */
export function useNow(): number {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 60_000);
		return () => clearInterval(timer);
	}, []);
	return now;
}
