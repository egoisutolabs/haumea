// Owns text on the page. `Prose` shows a Report or a message as Markdown: `react-markdown` builds elements, never
// HTML from the text, so what an agent or a system wrote cannot put a script in the page. `Line` shows one line
// of plain text. In both, a tool's name is code, so its underscores are never read as emphasis.
import Markdown from "react-markdown";
import { codeNames, linePieces } from "@/lib/format";
import { cn } from "@/lib/utils";

/** A text as Markdown, with the tool names in it as code. */
export const Prose = ({
    text,
    className,
}: {
    text: string;
    className?: string;
}) => (
    <div
        className={cn(
            "space-y-2 text-base leading-relaxed break-words [&_a]:underline [&_a]:decoration-line-strong [&_a]:underline-offset-4 [&_code]:rounded-sm [&_code]:bg-sunken [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.86em] [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-medium [&_li]:ml-4 [&_ol]:list-decimal [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-sunken [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_ul]:list-disc",
            className
        )}
    >
        <Markdown
            components={{
                a: ({ href, children }) => (
                    <a href={href} target="_blank" rel="noreferrer noopener">
                        {children}
                    </a>
                ),
            }}
        >
            {codeNames(text)}
        </Markdown>
    </div>
);

/**
 * One line of text, shown as written: no character is taken out. A span between backticks and a tool's name are
 * code.
 */
export const Line = ({ text }: { text: string }) => (
    <>
        {linePieces(text).map((piece, index) =>
            piece.code ? (
                <code key={index} className="font-mono text-[0.93em]">
                    {piece.text}
                </code>
            ) : (
                <span key={index}>{piece.text}</span>
            )
        )}
    </>
);
