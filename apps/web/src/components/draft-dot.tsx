// Owns the sign that a draft of the Policy waits: a dot beside the Policy destination, on every page. The draft
// is kept in the session (`lib/policy-draft.ts`), so leaving the Policy page loses nothing, and this dot says so.
import { useDraftWaits } from "@/lib/policy-draft";
import { cn } from "@/lib/utils";

/** A dot while a draft of the Policy is not applied. It shows nothing otherwise. */
export const PolicyDraftDot = ({ className }: { className?: string }) =>
    useDraftWaits() ? (
        <span
            role="img"
            aria-label="A draft of the Policy is not applied"
            title="A draft of the Policy is not applied"
            className={cn(
                "size-1.5 shrink-0 animate-arrive rounded-full bg-signal",
                className
            )}
        />
    ) : null;
