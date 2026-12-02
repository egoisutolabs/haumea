// Owns the title of the browser tab: the section, the destination and the product, with how many things need a
// person in front of it. A person with several tabs open finds the one they want, and sees that something waits.
import { useEffect } from "react";
import { DESTINATIONS } from "@/lib/destinations";
import { type Route } from "@/lib/route";

/** The title of a page: "(2) Tool permissions · Policy · haumea". */
export const titleOf = (route: Route, needs: number | undefined): string => {
    const destination = DESTINATIONS.find((entry) => entry.view === route.view);

    const section = destination?.sections.find(
        (entry) => entry.path === route.path[0]
    );

    const parts = route.invalid
        ? ["Not found"]
        : [section?.label, destination?.label].filter(
              (part): part is string => part !== undefined
          );

    const count = needs !== undefined && needs > 0 ? `(${needs}) ` : "";

    return `${count}${[...parts, "haumea"].join(" · ")}`;
};

/** Keeps the title of the tab in step with the address and with what needs a person. */
export const useDocumentTitle = (route: Route, needs: number | undefined) => {
    const title = titleOf(route, needs);

    useEffect(() => {
        document.title = title;
    }, [title]);
};
