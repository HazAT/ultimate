// The icons on this card: Lucide, https://lucide.dev, ISC licence.
const lucide = (path: string, width = 2) =>
	function Icon() {
		return (
			<svg
				aria-hidden="true"
				fill="none"
				focusable="false"
				stroke="currentColor"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth={width}
				viewBox="0 0 24 24"
			>
				<path d={path} />
			</svg>
		);
	};

export const Check = lucide("M20 6.5 9 17.5l-5-5", 3);
export const Undo = lucide("M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11");
export const Asking = lucide(
	"M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01",
);
export const Chevron = lucide("m9 18 6-6-6-6");
export const Reply = lucide("m15 10 5 5-5 5M4 4v7a4 4 0 0 0 4 4h12");
export const Up = lucide("m5 12 7-7 7 7M12 19V5");
export const Clip = lucide(
	"m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551",
);
export const Back = lucide("M14 9 9 4 4 9M20 20h-7a4 4 0 0 1-4-4V4");
