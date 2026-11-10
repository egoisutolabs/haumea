// An approval answer as message text, for Channels without buttons.
import type { ApprovalAnswer } from "./models/trigger.ts";

const APPROVAL_TEXT = /^\s*(approve|deny)\s+(\S+)\s*$/i;

/**
 * Read an approval answer from message text: `approve <id>` or `deny <id>`. Channels without buttons ask for this
 * text; the Engine accepts it only from an allowed person, as a button.
 */
export const approvalFromText = (text: string): ApprovalAnswer | undefined => {
    const match = APPROVAL_TEXT.exec(text);
    const verb = match?.[1]?.toLowerCase();
    const id = match?.[2];

    if (verb === undefined || id === undefined) return undefined;

    return { approvalId: id, verdict: verb === "approve" ? "approve" : "deny" };
};
