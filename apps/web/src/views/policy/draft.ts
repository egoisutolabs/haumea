// Owns the editor state: the one draft of the Policy across the sections, keeping it in the browser's session,
// following the applied revision while nothing is changed, and applying it against the revision it started from.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "@/components/ui/toast";
import { type PolicyConfig, api } from "@/lib/api";
import { same } from "@/lib/policy";
import { keepDraft, loadDraft } from "@/lib/policy-draft";

/** The draft: the Policy a person edits, and the revision it started from. */
export interface Draft {
    base: number;
    policy: PolicyConfig;
    /** Counts each time the whole draft is replaced, so the fields start again from it. */
    generation: number;
}

/** Keeps the draft across reloads and pages, and applies it against its base revision. */
export const usePolicyDraft = () => {
    const client = useQueryClient();
    const [draft, setDraft] = useState<Draft | undefined>();
    // The edits came back from the session: the page says so until they are applied or discarded.
    const [restored, setRestored] = useState(false);

    const read = useQuery({
        queryKey: ["policy"],
        queryFn: api.policy,
        refetchInterval: 10_000,
    });

    const { data } = read;

    const dirty =
        data !== undefined &&
        draft !== undefined &&
        !same(data.policy, draft.policy);

    useEffect(() => {
        if (data === undefined) return;

        // The first draft: the one the session kept, of whatever revision, or the applied Policy.
        if (draft === undefined) {
            const kept = loadDraft();
            const waits = kept !== undefined && !same(kept.policy, data.policy);

            setDraft({
                base: waits ? kept.base : data.revision,
                policy: waits ? kept.policy : data.policy,
                generation: 1,
            });
            setRestored(waits);

            return;
        }

        // With nothing changed, the draft follows the applied Policy.
        if (!dirty && draft.base !== data.revision)
            setDraft({
                base: data.revision,
                policy: data.policy,
                generation: draft.generation + 1,
            });
    }, [data, dirty, draft]);

    // The session keeps the draft, and forgets it once it is applied or discarded. It writes nothing before the
    // Policy is read and the draft is made from it: until then nothing is known to be discarded, and forgetting
    // here would lose the edits that a reload is about to bring back.
    useEffect(() => {
        if (data === undefined || draft === undefined) return;

        keepDraft(
            dirty ? { base: draft.base, policy: draft.policy } : undefined
        );
    }, [data, dirty, draft]);

    const save = useMutation({
        mutationFn: (now: Draft) => api.savePolicy(now.policy, now.base),
        onSuccess: async (done) => {
            if (done.done)
                toast.success(`Applied as revision ${done.revision}`, {
                    description:
                        "It applies now, to every new message and tool call.",
                });
            else toast.error(done.why ?? "The Policy was not applied.");

            // With the new revision read, the draft equals the applied Policy and follows it again.
            await client.invalidateQueries({ queryKey: ["policy"] });
            await client.invalidateQueries({ queryKey: ["settings"] });
            await client.invalidateQueries({ queryKey: ["overview"] });
        },
        onError: () => toast.error("haumea did not answer."),
    });

    return {
        draft,
        setDraft,
        data,
        read,
        dirty,
        /** Another save came since the draft began: applying it would write over that save. */
        stale: dirty && draft.base !== data.revision,
        save,
        restored: restored && dirty,
    };
};
