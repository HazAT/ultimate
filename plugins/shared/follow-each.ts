// Following one value of an object per key, for a set of keys that changes.
import { type Context, type NativeWatchable, withCancel } from "@earendil-works/pi-roam/v1";

type Followed<V> = { value: V | undefined; answered: boolean; stop(): void };

/**
 * Follows `open(key).value` for each key given to `sync`. `tell` hears every change: the values by key, `undefined` for
 * one that has none now (not answered yet, or failed), and whether each key has answered once. The same keys given
 * again tell nothing.
 */
export function followEach<K extends string, V>(
	open: (key: K, context: Context) => { readonly value: NativeWatchable<V>; release(): void },
	tell: (values: ReadonlyMap<K, V | undefined>, answered: boolean) => void,
	context: Context,
): { sync(keys: Iterable<K>): void; stop(): void } {
	const each = new Map<K, Followed<V>>();
	let stopped = false;
	let synced = false;
	const told = () => {
		if (stopped) return;
		const all = [...each];
		tell(
			new Map(all.map(([key, { value }]) => [key, value])),
			all.every(([, { answered }]) => answered),
		);
	};
	const follow = (key: K): Followed<V> => {
		const { context: own, cancel } = withCancel(context);
		const { value, release } = open(key, own);
		let ended = false;
		const followed: Followed<V> = {
			value: undefined,
			answered: false,
			stop: () => {
				ended = true;
				cancel();
				release();
			},
		};
		const take = (now: V | undefined) => {
			if (ended) return;
			followed.value = now;
			followed.answered = true;
			told();
		};
		value.watch(own).then(
			(watch) => {
				if (ended) return;
				take(watch.value);
				watch.start(async (call) => take(call.kind === "value" ? call.value : undefined));
			},
			() => take(undefined),
		);
		return followed;
	};
	return {
		sync: (keys) => {
			if (stopped) return;
			const wanted = new Set(keys);
			let changed = !synced;
			synced = true;
			for (const [key, followed] of each)
				if (!wanted.has(key)) {
					changed = true;
					each.delete(key);
					followed.stop();
				}
			for (const key of wanted)
				if (!each.has(key)) {
					changed = true;
					each.set(key, follow(key));
				}
			if (changed) told();
		},
		stop: () => {
			stopped = true;
			for (const { stop } of each.values()) stop();
			each.clear();
		},
	};
}
