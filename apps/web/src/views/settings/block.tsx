// Owns the frame of one part of a Settings tab: its title, one line that says what the part is, and its content.
import { type ReactNode } from "react";
import { Section } from "@/components/page";

/** A titled part of a tab. `hint` says what a person reads there; `aside` stands at the right of the title. */
export const Block = ({
    title,
    hint,
    aside,
    children,
}: {
    title: string;
    hint?: ReactNode;
    aside?: ReactNode;
    children: ReactNode;
}) => (
    <Section title={title} aside={aside}>
        {hint !== undefined && (
            <p className="max-w-2xl pt-1 text-sm text-ink-2">{hint}</p>
        )}
        {children}
    </Section>
);
