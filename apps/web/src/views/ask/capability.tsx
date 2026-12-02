// Owns what Ask says about itself: which model reads a message, the messages that work here, and the first
// screen of an empty Ask. Every fact comes from haumea (`/api/ask/capability`): the page promises nothing else.
import { useState } from "react";
import { InlineLink } from "@/components/list-states";
import { Orbit } from "@/components/shell/brand";
import { Dot } from "@/components/state";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle,
} from "@/components/ui/dialog";
import { Code, Kbd } from "@/components/ui/kbd";
import { type Health } from "@/lib/api";
import { type Capability, type Example } from "@/lib/api/answers";
import { type Judging } from "@/lib/api/inbox";
import { ago } from "@/lib/format";
import { href } from "@/lib/route";

/** The first sentence of a text, without its full stop: the cause, where a line has room for one. */
const firstSentence = (text: string): string =>
    (text.split(/(?<=[.!?])\s/)[0] ?? text).replace(/[.!?]$/, "");

/** What happens when a call of each tier is sent, in a person's words. */
const TIER_WORDS: Record<Example["tier"], string> = {
    read: "runs at once",
    auto: "runs at once, may change something",
    confirm: "asks for your approval first",
};

/** Sentences that a model can answer. They are offered only when a model reads the message. */
const SENTENCES = [
    "What are you working on right now?",
    "Is anything stuck or waiting for a person?",
    "Summarize what happened in the last hour.",
];

/** The messages offered: haumea's examples for the rule model, plain sentences for a real one. */
const Offers = ({
    capability,
    choose,
}: {
    capability: Capability;
    choose: (text: string) => void;
}) => {
    const offers = capability.model.rules
        ? capability.examples.map((example) => ({
              text: example.text,
              code: true,
              after: TIER_WORDS[example.tier],
          }))
        : SENTENCES.map((text) => ({ text, code: false, after: "" }));

    if (offers.length === 0)
        return (
            <p className="text-sm text-ink-2">
                No tool may run under the Policy now, so no call would work.{" "}
                <InlineLink href={href("policy", "tools")}>
                    Tool permissions
                </InlineLink>
            </p>
        );

    return (
        <ul
            aria-label="Messages that work here"
            className="w-full divide-y divide-line border-y border-line"
        >
            {offers.map((offer) => (
                <li key={offer.text}>
                    <button
                        type="button"
                        onClick={() => choose(offer.text)}
                        className="group flex w-full flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 rounded-sm py-2 text-left text-base text-ink-2 transition-colors hover:text-ink"
                    >
                        {offer.code ? (
                            <code className="min-w-0 font-mono text-sm break-all text-ink">
                                {offer.text}
                            </code>
                        ) : (
                            <span>{offer.text}</span>
                        )}
                        {offer.after !== "" && (
                            <span className="text-xs text-ink-3">
                                {offer.after}
                            </span>
                        )}
                    </button>
                </li>
            ))}
        </ul>
    );
};

/** Who reads a message here, in one or two sentences. */
const WhoAnswers = ({ capability }: { capability: Capability }) =>
    capability.model.rules ? (
        <p className="text-base text-ink-2">
            The offline rule model answers here: no model reads a sentence. Type
            one tool call, as{" "}
            <Code>{capability.syntax ?? "call <tool> {}"}</Code>.
        </p>
    ) : (
        <p className="text-base text-ink-2">
            The model <Code>{capability.model.name}</Code> reads your message.
            Write what you need in plain words.
        </p>
    );

/** How many tools the agent may call, with the way to all of them. */
const ToolsLine = ({ capability }: { capability: Capability }) => {
    const may = capability.tools.filter((tool) => tool.tier !== "deny").length;
    const not = capability.tools.length - may;

    return (
        <p className="text-sm text-ink-3">
            {may} tool{may === 1 ? "" : "s"} may run
            {not > 0 &&
                `, ${not} ${not === 1 ? "has" : "have"} no tool permission`}
            .{" "}
            <InlineLink
                href={href("settings", "tools")}
                className="font-normal text-ink-2"
            >
                All tools and their arguments
            </InlineLink>
        </p>
    );
};

/**
 * The first screen of an empty Ask: who answers, messages that work, what the Policy does with a message, and
 * the keys. `send` sends an offered message as it stands.
 */
export const FirstRun = ({
    capability,
    send,
}: {
    capability: Capability | undefined;
    send: (text: string) => void;
}) => (
    <div className="m-auto flex w-full max-w-md animate-arrive flex-col items-start gap-4">
        <Orbit />
        <h2 className="text-xl font-semibold">Ask haumea</h2>
        {capability !== undefined && (
            <>
                <WhoAnswers capability={capability} />
                <Offers capability={capability} choose={send} />
                <ToolsLine capability={capability} />
            </>
        )}
        <p className="text-sm text-ink-2">
            Your message is judged like any message in the team chat: the Policy
            decides what haumea may do, and a tool call that needs an Approval
            asks you here.
        </p>
        {/* The keys of a keyboard: a phone has none. */}
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3 max-sm:hidden">
            <span>
                <Kbd>Enter</Kbd> sends
            </span>
            <span>
                <Kbd>Shift Enter</Kbd> new line
            </span>
            <span>
                <Kbd>↑</Kbd> your last message
            </span>
            <span>
                <Kbd>?</Kbd> every key
            </span>
        </p>
    </div>
);

/**
 * The line under the composer: who reads the message. With the rule model it holds the syntax and opens the
 * examples; `write` puts a chosen example in the composer.
 */
export const ModelLine = ({
    capability,
    write,
    worker,
    judging,
}: {
    capability: Capability | undefined;
    write: (text: string) => void;
    /** The health of the model that does the work, as the Overview reads it. */
    worker?: Health | undefined;
    /** How the judging of new messages is, as the Overview reads it. */
    judging?: Judging | undefined;
}) => {
    const [open, setOpen] = useState(false);

    // The line never says that a model answers while haumea knows that it does not.
    if (judging?.state === "failing")
        return (
            <span role="status" className="text-ink-2">
                <Dot tone="fault" className="mr-1.5" />
                haumea cannot judge a new message now
                {judging.failed === undefined
                    ? ": the model that judges does not answer"
                    : `: ${firstSentence(judging.failed.why)}`}
                . A message you send is stored and is not judged until you
                choose Judge again.{" "}
                <InlineLink href={href("overview")} className="text-ink-2">
                    See why
                </InlineLink>
            </span>
        );

    if (worker !== undefined && worker.state !== "ok")
        return (
            <span role="status" className="text-ink-2">
                <Dot tone="fault" className="mr-1.5" />
                The model that does the work does not answer since{" "}
                {ago(worker.since)}. A message you send is stored and judged;
                its work starts when the model answers.{" "}
                <InlineLink href={href("overview")} className="text-ink-2">
                    See why
                </InlineLink>
            </span>
        );

    if (capability === undefined)
        return <span>Enter sends. Shift and Enter makes a new line.</span>;

    if (!capability.model.rules)
        return (
            <span>
                <code className="font-mono">{capability.model.name}</code>{" "}
                answers. Enter sends, Shift and Enter makes a new line.
            </span>
        );

    return (
        <span className="flex flex-wrap items-baseline gap-x-1.5">
            <span>
                The offline rule model answers: it runs one tool call and reads
                no sentence. Type <kbd className="font-mono">/</kbd> to pick a
                tool, or
            </span>
            <code className="font-mono text-ink-2">{capability.syntax}</code>
            <button
                type="button"
                onClick={() => setOpen(true)}
                className="rounded-sm font-medium text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink"
            >
                Examples
            </button>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent>
                    <DialogTitle>Messages that work here</DialogTitle>
                    <DialogDescription>
                        Choose one to put it in the message field.
                    </DialogDescription>
                    <div className="mt-4 space-y-3">
                        <Offers
                            capability={capability}
                            choose={(text) => {
                                write(text);
                                setOpen(false);
                            }}
                        />
                        <ToolsLine capability={capability} />
                    </div>
                </DialogContent>
            </Dialog>
        </span>
    );
};
