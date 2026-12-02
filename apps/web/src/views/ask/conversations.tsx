// Owns the list of a person's conversations: beside the conversation on a wide screen, and in a sheet that the
// conversation's header opens on a phone. The list is one tab stop with the arrow keys; a search narrows it and
// marks what matched.
import {
    fuzzyScore,
    matchRanges,
    matchSegments,
} from "@ui-sdk/react/text-match";
import { ChevronsUpDown, MessageSquarePlus } from "lucide-react";
import { useState } from "react";
import { FirstRead, type FailedRead } from "@/components/list-states";
import { Option, OptionList } from "@/components/option-list";
import { Sheet } from "@/components/sheet";
import { Dot } from "@/components/state";
import { Button, buttonClass } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type ConversationSummary } from "@/lib/api";
import { stateWord } from "@/lib/words/states";
import { ago } from "@/lib/format";
import { go, href, useUrlState } from "@/lib/route";
import { cn } from "@/lib/utils";

/** From how many conversations on the list has a search. */
const SEARCH_FROM = 6;

/** What a conversation without a first message is called. */
export const UNTITLED = "New conversation";

/** The title of a conversation with the letters that the search matched marked. */
const Title = ({ title, words }: { title: string; words: string }) => (
    <span className="truncate">
        {matchSegments(title, matchRanges(title, words, "fuzzy")).map(
            (segment, index) =>
                segment.match ? (
                    <mark
                        key={index}
                        className="bg-transparent font-semibold text-ink"
                    >
                        {segment.text}
                    </mark>
                ) : (
                    <span key={index}>{segment.text}</span>
                )
        )}
    </span>
);

/** The conversations that the search keeps, the best match first. Without words, all in their order. */
export const found = (
    list: readonly ConversationSummary[],
    words: string
): ConversationSummary[] =>
    words.trim() === ""
        ? [...list]
        : list
              .flatMap((entry) => {
                  const score = fuzzyScore(entry.title, words.trim());

                  return score > 0 ? [{ entry, score }] : [];
              })
              .sort((left, right) => right.score - left.score)
              .map(({ entry }) => entry);

/** The list itself: the search when it is long, the options, and what an empty list says. */
const Conversations = ({
    list,
    id,
    onChoose,
}: {
    list: { data: ConversationSummary[] | undefined } & FailedRead;
    id: string | undefined;
    onChoose: (id: string) => void;
}) => {
    const [words, setWords] = useUrlState("q", "", true);
    const all = list.data ?? [];
    const shown = found(all, words);

    return (
        <>
            {all.length >= SEARCH_FROM && (
                <div className="px-1 pb-2">
                    <Input
                        type="search"
                        value={words}
                        onChange={(event) => setWords(event.target.value)}
                        aria-label="Find a conversation"
                        placeholder="Find a conversation"
                        className="h-7 text-sm"
                    />
                </div>
            )}
            {list.data === undefined && (
                <FirstRead what="the conversations" query={list} />
            )}
            {list.data?.length === 0 && (
                <p className="px-2 py-2 text-sm text-ink-3">
                    No conversation yet. Write a message to start the first one;
                    each conversation shows here.
                </p>
            )}
            {all.length > 0 && shown.length === 0 && (
                <p className="px-2 py-2 text-sm text-ink-3">
                    No conversation has these words.
                </p>
            )}
            {shown.length > 0 && (
                <OptionList
                    label="Conversations"
                    value={id}
                    onChoose={onChoose}
                    className="outline-none"
                >
                    {shown.map((entry) => (
                        <Option
                            key={entry.id}
                            value={entry.id}
                            text={entry.title || UNTITLED}
                            href={href("ask", entry.id)}
                            className="flex flex-col gap-0.5"
                        >
                            <span className="flex min-w-0 items-center gap-2 text-sm">
                                {/* Work of the conversation is open: it runs, or it waits for the person. */}
                                {entry.open > 0 && <Dot tone="act" />}
                                <Title
                                    title={entry.title || UNTITLED}
                                    words={words.trim()}
                                />
                            </span>
                            <span className="flex min-w-0 items-baseline gap-1.5 text-xs text-ink-3">
                                {entry.latest !== undefined && (
                                    <span
                                        className={cn(
                                            "truncate",
                                            entry.latest.state === "person" &&
                                                "font-medium text-ink",
                                            entry.latest.state === "failed" &&
                                                "font-medium text-fault"
                                        )}
                                    >
                                        {entry.latest.state === "person"
                                            ? "waits for you"
                                            : stateWord(
                                                  entry.latest.family,
                                                  entry.latest.state
                                              ).toLowerCase()}
                                        {" ·"}
                                    </span>
                                )}
                                <span className="shrink-0">
                                    {ago(entry.at)}
                                </span>
                            </span>
                        </Option>
                    ))}
                </OptionList>
            )}
        </>
    );
};

type List = { data: ConversationSummary[] | undefined } & FailedRead;

/** The conversations beside the conversation, on a wide screen. */
export const ConversationRail = ({
    list,
    id,
}: {
    list: List;
    id: string | undefined;
}) => (
    <aside
        aria-label="Conversations"
        className="hidden w-60 shrink-0 flex-col border-r border-line md:flex"
    >
        <div className="p-3">
            <a
                href={href("ask")}
                className={cn(buttonClass("secondary"), "w-full")}
            >
                <MessageSquarePlus /> New conversation
            </a>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            <Conversations
                list={list}
                id={id}
                onChoose={(next) => go("ask", next)}
            />
        </div>
    </aside>
);

/**
 * The conversation's name as the control that switches, and New, for the header on a phone: the list opens in
 * a sheet from the bottom edge.
 */
export const ConversationSwitch = ({
    list,
    id,
    title,
}: {
    list: List;
    id: string | undefined;
    title: string;
}) => {
    const [open, setOpen] = useState(false);

    return (
        <div className="flex min-w-0 flex-1 items-center gap-1 md:hidden">
            <Sheet
                open={open}
                onOpenChange={setOpen}
                title="Conversations"
                trigger={
                    <Button
                        variant="ghost"
                        aria-label={`Switch conversation. Now: ${title}`}
                        className="min-w-0 flex-1 justify-start px-2"
                    >
                        <span className="truncate font-medium text-ink">
                            {title}
                        </span>
                        <ChevronsUpDown className="text-ink-3" />
                    </Button>
                }
            >
                <Conversations
                    list={list}
                    id={id}
                    onChoose={(next) => {
                        setOpen(false);
                        go("ask", next);
                    }}
                />
            </Sheet>
            <a
                href={href("ask")}
                aria-label="New conversation"
                className={buttonClass("secondary", "icon")}
            >
                <MessageSquarePlus />
            </a>
        </div>
    );
};
