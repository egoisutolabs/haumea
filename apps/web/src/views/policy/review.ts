// Owns the review of the draft as the API answers it: what applying it would change, what its tool rules cover,
// and the plain words of the Policy. The page asks again a moment after each edit, and keeps the last answer on
// the page until the next one comes, marked as not being of the draft a person sees.
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { PolicyConfig } from "@/lib/api";
import {
    type PolicyReview,
    policyApi,
    unreadable,
} from "@/lib/api/policy-review";

/** How long the page waits after an edit before it asks: a person who types gets one review, not one a key. */
const SETTLE_MS = 150;

const useSettled = <T>(value: T, key: string): T => {
    const [settled, setSettled] = useState({ value, key });

    useEffect(() => {
        if (settled.key === key) return undefined;

        const timer = setTimeout(() => setSettled({ value, key }), SETTLE_MS);

        return () => clearTimeout(timer);
    }, [value, key, settled.key]);

    return settled.value;
};

/**
 * The review of `policy` against the applied revision `revision`. `review` is the last one haumea could make;
 * `current` says that it is of exactly this `policy`, so its changes are the ones a save would make. `unread` is
 * haumea's sentence when it cannot read the draft as a Policy.
 */
export const useReview = (
    policy: PolicyConfig | undefined,
    revision: number | undefined
) => {
    const key = JSON.stringify(policy);
    const asked = useSettled(policy, key);
    const askedKey = JSON.stringify(asked);

    const query = useQuery({
        queryKey: ["policy", "review", revision, askedKey],
        queryFn: () =>
            asked === undefined
                ? Promise.reject(new Error("no draft"))
                : policyApi.review(asked),
        enabled: asked !== undefined && revision !== undefined,
        placeholderData: keepPreviousData,
    });

    const last = useRef<PolicyReview | undefined>(undefined);
    const { data } = query;

    if (data !== undefined && !unreadable(data)) last.current = data;

    const answered = !query.isPlaceholderData && askedKey === key;

    return {
        review: last.current,
        current:
            answered &&
            data !== undefined &&
            !unreadable(data) &&
            data.revision === revision,
        unread:
            answered && data !== undefined && unreadable(data)
                ? data.invalid
                : undefined,
        query,
    };
};
