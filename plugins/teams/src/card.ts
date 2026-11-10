// The outgoing activity of a Teams message: plain markdown, or the approval card.
import type { OutboundMessage } from "@haumea/core/plugin";

/** The outgoing activity: plain markdown, or an Adaptive Card with approve and deny buttons. */
export const activityFor = (message: OutboundMessage) => {
    if (message.purpose !== "approval" || message.approvalId === undefined) {
        return { type: "message", text: message.text, textFormat: "markdown" };
    }

    const submit = (title: string, verdict: "approve" | "deny") => ({
        type: "Action.Submit",
        title,
        data: { haumeaApproval: message.approvalId, verdict },
    });

    return {
        type: "message",
        attachments: [
            {
                contentType: "application/vnd.microsoft.card.adaptive",
                content: {
                    type: "AdaptiveCard",
                    version: "1.5",
                    body: [
                        { type: "TextBlock", text: message.text, wrap: true },
                    ],
                    actions: [
                        submit("Approve", "approve"),
                        submit("Deny", "deny"),
                    ],
                },
            },
        ],
    };
};
