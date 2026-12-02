// Owns the status line at the top of every page. It answers two questions in one line: does anything need me,
// and is haumea working? Beside it are the search of everything and the theme on a phone.
import { Search } from "lucide-react";
import { Hint } from "@/components/hint";
import { ThemeSwitch } from "@/components/shell/theme-switch";
import { type Shell } from "@/components/shell/use-shell";
import { Dot } from "@/components/state";
import { Kbd } from "@/components/ui/kbd";
import { href } from "@/lib/route";
import { type InboxCounts } from "@/lib/api/inbox";
import { inboxSentence } from "@/lib/words/reasons";
import { type Tone } from "@/lib/words/tones";

/** The id of the Overview's section of what needs a decision: the status line brings a person to it. */
export const ATTENTION = "attention";

const HEALTH_TONES: Record<Shell["health"]["tone"], Tone> = {
    ok: "done",
    busy: "live",
    error: "fault",
};

/**
 * What the line says of what needs a person: what failed and what waits for a decision are told apart, so the
 * line never calls failed work a decision.
 */
export const needsWords = (
    needs: number | undefined,
    counts?: InboxCounts
): string =>
    needs === undefined
        ? "Reading…"
        : counts !== undefined
          ? inboxSentence(counts)
          : needs === 0
            ? "Nothing needs you"
            : `${needs} need${needs === 1 ? "s" : ""} your decision`;

/** The tone of the first mark: red when something failed or waits too long, the accent when something waits. */
const needsTone = (shell: Shell): Tone =>
    (shell.counts?.failed ?? 0) > 0
        ? "fault"
        : (shell.counts?.late ?? 0) > 0
          ? "late"
          : (shell.needs ?? 0) > 0
            ? "act"
            : "quiet";

export const StatusLine = ({
    shell,
    onSearch,
    onAttention,
}: {
    shell: Shell;
    /** Opens the command palette. */
    onSearch: () => void;
    /** Goes to what needs a decision on the Overview. */
    onAttention: () => void;
}) => (
    <header className="flex h-11 shrink-0 items-center gap-x-4 border-b border-line px-4 text-sm sm:px-8">
        <a
            href={href("overview")}
            onClick={(event) => {
                event.preventDefault();
                onAttention();
            }}
            className="flex min-w-0 shrink items-center gap-2 rounded-sm max-sm:flex-1"
        >
            <Dot tone={needsTone(shell)} />
            <span
                className={
                    (shell.needs ?? 0) > 0
                        ? "truncate font-medium text-ink"
                        : "truncate text-ink-2"
                }
            >
                {needsWords(shell.needs, shell.counts)}
            </span>
        </a>
        <Hint
            text={shell.health.hint}
            side="bottom"
            render={
                <a href={href("overview")} aria-label={shell.health.text} />
            }
            className="flex min-w-0 items-center gap-2 max-sm:hidden"
        >
            <Dot tone={HEALTH_TONES[shell.health.tone]} />
            <span
                className={
                    shell.health.tone === "error"
                        ? "truncate text-fault"
                        : "truncate text-ink-2"
                }
            >
                {shell.health.text}
            </span>
        </Hint>
        {shell.recover > 0 && (
            <a
                href={href("overview", "recovery")}
                className="flex items-center gap-2 rounded-sm text-ink-2 max-sm:hidden"
            >
                <Dot tone="act" />
                {shell.recover} to recover
            </a>
        )}
        <div className="ml-auto flex items-center gap-1">
            <button
                type="button"
                onClick={onSearch}
                aria-label="Search and go to: a place, a Ticket or a conversation"
                className="flex h-7 items-center gap-2 rounded-md border border-line px-2 text-ink-3 transition-colors hover:border-line-strong hover:text-ink"
            >
                <Search aria-hidden="true" className="size-3.5" />
                <span className="max-md:hidden">Search or go to…</span>
                <Kbd className="border-0 bg-transparent px-0 max-md:hidden">
                    ⌘K
                </Kbd>
            </button>
            <ThemeSwitch className="sm:hidden" />
        </div>
    </header>
);
