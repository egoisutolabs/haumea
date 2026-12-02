// Owns haumea's mark: the long, tilted body of the dwarf planet, its ring, and one of its two moons in the
// accent. The moon is the one spot of color of the frame: it is the same hue as what needs a person. The app icon
// is the same drawing (`assets/icon.svg`).
import { cn } from "@/lib/utils";

/** The mark, in the color of the text around it, with its moon in the accent. */
export const Mark = ({ className }: { className?: string }) => (
    <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className={cn("size-6", className)}
        fill="none"
    >
        <ellipse
            cx="12"
            cy="12"
            rx="10.2"
            ry="3.3"
            transform="rotate(-24 12 12)"
            stroke="currentColor"
            strokeWidth="1.1"
            opacity="0.45"
        />
        <ellipse
            cx="12"
            cy="12"
            rx="5.4"
            ry="3.2"
            transform="rotate(-24 12 12)"
            fill="currentColor"
        />
        <circle cx="20.2" cy="6.1" r="1.5" className="fill-signal" />
    </svg>
);

/**
 * The mark as the sign of an empty place: the ring and the moon, large and quiet. An empty page shows what
 * haumea is, not a paragraph about nothing.
 */
export const Orbit = ({ className }: { className?: string }) => (
    <svg
        viewBox="0 0 96 48"
        aria-hidden="true"
        className={cn("h-12 w-24 text-line-strong", className)}
        fill="none"
    >
        <ellipse
            cx="48"
            cy="24"
            rx="44"
            ry="13"
            transform="rotate(-12 48 24)"
            stroke="currentColor"
            strokeWidth="1"
        />
        <ellipse
            cx="48"
            cy="24"
            rx="15"
            ry="8.5"
            transform="rotate(-12 48 24)"
            className="fill-line"
        />
        <circle cx="87" cy="13" r="2.5" className="fill-signal" />
    </svg>
);
