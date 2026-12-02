// Owns why a piece of work was allowed, on its page: the reason in haumea's sentence, the Policy it was accepted
// under, what the model said (labeled as the model's, not as the reason), the Decisions about this work, and the
// other Decisions of its conversation one level below, labeled as related.
import { EmptyLine, InlineLink } from "@/components/list-states";
import { Line } from "@/components/markdown";
import { State } from "@/components/state";
import { Disclosure } from "@/components/ui/disclosure";
import { Code } from "@/components/ui/kbd";
import { type Decision, type TicketDetail } from "@/lib/api";
import { ago } from "@/lib/format";
import { href } from "@/lib/route";
import { decisionReason } from "@/lib/words/states";

/** The Decisions as rows: what was decided, why, and when. */
const Decisions = ({
    decisions,
    assessment,
}: {
    decisions: readonly Decision[];
    /** The model's words, when the page shows them above: a row with the same words does not repeat them. */
    assessment?: string | undefined;
}) => (
    <ul className="divide-y divide-line">
        {decisions.map((decision) => (
            <li
                key={decision.id}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1.5 text-sm"
            >
                <State
                    family="decision"
                    state={decision.kind}
                    className="w-36 shrink-0"
                />
                <span className="min-w-0 flex-1 break-words text-ink-2">
                    {assessment !== undefined &&
                    decisionReason(decision) === assessment
                        ? decision.kind === "accept"
                            ? "This opened the work."
                            : "For the reason the model gave."
                        : decisionReason(decision)}
                </span>
                <span className="text-xs text-ink-3">{ago(decision.at)}</span>
            </li>
        ))}
    </ul>
);

/** The Policy the work was accepted under, and whether it is still the one in force. */
const UnderPolicy = ({
    version,
    current,
    rules,
}: {
    version: string;
    current: boolean | undefined;
    rules: readonly string[];
}) => (
    <p className="text-sm text-ink-2">
        Accepted under the Policy <Code>{version}</Code>
        {current === true && ", which is the one in force"}
        {current === false &&
            ". The Policy changed since: the work keeps what it was allowed"}
        {rules.length > 0 && (
            <>
                {"; work rule"}
                {rules.length === 1 ? " " : "s "}
                {rules.map((rule, index) => (
                    <span key={rule}>
                        {index > 0 && ", "}
                        <InlineLink href={href("policy", "work")}>
                            {rule}
                        </InlineLink>
                    </span>
                ))}
            </>
        )}
        . <InlineLink href={href("policy", "revisions")}>Revisions</InlineLink>
    </p>
);

export const Authorization = ({ data }: { data: TicketDetail }) => {
    const { ticket, row, authorization } = data;

    // An older haumea answers no authorization: the page says what the Mandate holds, and lists every Decision.
    if (authorization === undefined)
        return (
            <div className="space-y-3 pt-1">
                <p className="text-base">
                    {ticket.mandate.strength === "explicit"
                        ? `${row.actor} asked for it.`
                        : `haumea started it by itself from a message of ${row.actor}.`}
                </p>
                <UnderPolicy
                    version={ticket.mandate.policyVersion}
                    current={undefined}
                    rules={ticket.mandate.rules}
                />
                {data.decisions.length > 0 && (
                    <Decisions decisions={data.decisions} />
                )}
            </div>
        );

    const others = authorization.related.length;

    return (
        <div className="space-y-3 pt-1">
            <p className="text-base">
                <Line text={authorization.said} />
            </p>
            <UnderPolicy
                version={authorization.policyVersion}
                current={authorization.current}
                rules={authorization.rules}
            />
            {authorization.assessment !== undefined && (
                <div className="border-l-2 border-line-strong pl-3">
                    <p className="text-xs text-ink-3">
                        What the model said about the request. It explains; the
                        Policy decided.
                    </p>
                    <p className="text-sm text-ink-2">
                        <Line text={authorization.assessment} />
                    </p>
                </div>
            )}
            <div className="space-y-1">
                <p className="text-xs text-ink-3">
                    What haumea decided about this work
                </p>
                {authorization.own.length === 0 ? (
                    <EmptyLine>
                        No Decision is recorded for this work: it is older than
                        the Decisions haumea keeps.
                    </EmptyLine>
                ) : (
                    <Decisions
                        decisions={authorization.own}
                        assessment={authorization.assessment}
                    />
                )}
            </div>
            {others > 0 && (
                <Disclosure
                    summary={`Related: ${others} other decision${others === 1 ? "" : "s"} in the same conversation, not about this work`}
                >
                    <div className="pt-1 pl-5">
                        <Decisions decisions={authorization.related} />
                    </div>
                </Disclosure>
            )}
        </div>
    );
};
