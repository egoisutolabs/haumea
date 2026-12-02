// Owns the filter bar of a list: a search field and the filters beside it. Every value lives in the address
// (`useUrlState`), so a reload, Back and a copied link keep the same list.
import { Search, X } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { useShortcut } from "@ui-sdk/react/shortcuts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { navigate, useRoute, useUrlState } from "@/lib/route";
import { cn } from "@/lib/utils";

/**
 * The search field of a list, kept in the address under `name`. A slash puts the cursor in it from anywhere on
 * the page, and Escape clears it.
 */
export const SearchFilter = ({
    name = "q",
    label,
    placeholder,
    resets,
    className,
}: {
    name?: string;
    /** A key of the address that a new search removes, such as the page of the list. */
    resets?: string;
    /** The accessible name: "Search the work". */
    label: string;
    placeholder: string;
    className?: string;
}) => {
    const [words, setOnly] = useUrlState(name, "", true);
    const route = useRoute();

    const setWords = (next: string) =>
        resets === undefined || route.query[resets] === undefined
            ? setOnly(next)
            : navigate(
                  {
                      view: route.view,
                      path: route.path,
                      query: {
                          ...route.query,
                          [name]: next === "" ? undefined : next,
                          [resets]: undefined,
                      },
                  },
                  true
              );

    const input = useRef<HTMLInputElement>(null);

    useShortcut("/", () => input.current?.focus(), {
        description: `${label} (where a list has a search)`,
    });

    return (
        <div
            className={cn(
                "relative min-w-40 flex-1 max-sm:basis-full sm:max-w-80",
                className
            )}
        >
            <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-3"
            />
            <Input
                ref={input}
                aria-label={label}
                value={words}
                onChange={(event) => setWords(event.target.value)}
                onKeyDown={(event) => {
                    if (event.key !== "Escape" || words === "") return;

                    event.preventDefault();
                    setWords("");
                }}
                placeholder={placeholder}
                className="pr-8 pl-8"
            />
            {words === "" ? (
                <Kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2">
                    /
                </Kbd>
            ) : (
                <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Clear the search"
                    className="absolute top-1/2 right-0.5 -translate-y-1/2"
                    onClick={() => setWords("")}
                >
                    <X />
                </Button>
            )}
        </div>
    );
};

/** The row that a list's search and filters stand in. It wraps on a narrow screen. */
export const FilterBar = ({
    children,
    className,
}: {
    children: ReactNode;
    className?: string;
}) => (
    <div
        role="search"
        className={cn("flex flex-wrap items-center gap-2", className)}
    >
        {children}
    </div>
);
