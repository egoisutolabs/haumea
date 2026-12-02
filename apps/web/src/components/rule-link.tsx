// Owns the link from a tool to the rule of the Policy that decides a call of it. A pause on the link shows the
// rule itself (ui-sdk's HoverCard): everything in the preview is also on the page the link goes to.
import * as Part from "@ui-sdk/react/hover-card";
import type { ReactNode } from "react";
import { Code } from "@/components/ui/kbd";
import { type DecidingRule } from "@/lib/api/settings";
import { hrefOf } from "@/lib/route";

/** Where a tool rule is in the Policy: the Tool permissions, with the rule's number in the address. */
export const ruleHref = (rule: Pick<DecidingRule, "number">): string =>
    hrefOf({
        view: "policy",
        path: ["tools"],
        query: { rule: String(rule.number) },
    });

/** A link to one tool rule, with the rule as its preview. */
export const RuleLink = ({
    rule,
    children,
}: {
    rule: DecidingRule;
    children?: ReactNode;
}) => (
    <Part.HoverCard delay={300} closeDelay={120}>
        <Part.HoverCardTrigger
            href={ruleHref(rule)}
            className="rounded-sm font-medium text-ink underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-ink"
        >
            {children ?? `rule ${rule.number}`}
        </Part.HoverCardTrigger>
        <Part.HoverCardContent
            side="top"
            sideOffset={6}
            className="z-50 w-72 origin-(--transform-origin) space-y-1.5 rounded-lg border border-line bg-surface p-3 text-sm shadow-pop transition-[opacity,scale] duration-(--fast) data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:opacity-0"
        >
            <p className="text-xs text-ink-3">
                Rule {rule.number} of the tool permissions
            </p>
            <p>
                Tools named <Code>{rule.pattern}</Code> are{" "}
                <Code>{rule.tier}</Code>
                {rule.when === undefined ? "." : ", when the call has"}
            </p>
            {rule.when !== undefined && (
                <ul className="space-y-0.5">
                    {Object.entries(rule.when).map(([name, pattern]) => (
                        <li key={name}>
                            <Code>{name}</Code> like <Code>{pattern}</Code>
                        </li>
                    ))}
                </ul>
            )}
        </Part.HoverCardContent>
    </Part.HoverCard>
);
