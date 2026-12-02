// Owns the shape of one change between two Policies: a sentence, the section of the Policy page it is about, and
// whether it removes a protection.

/** The section of the Policy page that shows what a change is about. */
export type PolicySection = "work" | "people" | "tools";

/** One change, as a sentence. Text between backticks is a name of the Policy, shown as code. */
export interface PolicyChange {
    readonly section: PolicySection;
    readonly text: string;
    /** The change removes a protection: more can start, more people can ask, or a call needs no person any more. */
    readonly widening: boolean;
}

/** Make one change. */
export const change = (
    section: PolicySection,
    text: string,
    widening = false
): PolicyChange => ({ section, text, widening });

/** A name of the Policy inside a sentence: the page shows it as code. */
export const code = (text: string): string => `\`${text}\``;
