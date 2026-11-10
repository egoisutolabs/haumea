// The text of a Report or a message, as Markdown. `react-markdown` builds elements, never HTML from the text, so what
// an agent or a system wrote cannot put a script in the page.
import Markdown from "react-markdown";
import { cn } from "@/lib/utils";

export const Prose = ({
    text,
    className,
}: {
    text: string;
    className?: string;
}) => (
    <div
        className={cn(
            "space-y-2 text-sm leading-relaxed break-words [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.85em] [&_h1]:text-base [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-medium [&_li]:ml-4 [&_ol]:list-decimal [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_ul]:list-disc",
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
            {text}
        </Markdown>
    </div>
);
