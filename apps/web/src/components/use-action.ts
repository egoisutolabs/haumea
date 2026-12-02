// Owns how a person's action runs from any view: one request at a time, a notice that says what came of it, and
// the page's reads asked again.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { toast } from "@/components/ui/toast";
import { type Done } from "@/lib/api";

/** One action: the request, and what the notice says when haumea took it. */
export interface Action {
    run: () => Promise<Done>;
    done: string;
}

/**
 * Runs an action of a person. `isPending` is true while the request runs: turn the action's buttons off with it,
 * so a second press sends nothing. A refusal shows haumea's own sentence.
 */
export const useAction = () => {
    const client = useQueryClient();
    // Two presses in one moment come before the page is drawn again: the lock holds from the first one.
    const running = useRef(false);

    const action = useMutation({
        mutationFn: ({ run }: Action) => run(),
        onSuccess: (answer, { done }) => {
            if (answer.done) toast.success(done);
            else toast.error(answer.why ?? answer.error ?? "Not done");

            void client.invalidateQueries();
        },
        onSettled: () => {
            running.current = false;
        },
    });

    return {
        isPending: action.isPending,
        mutate: (next: Action) => {
            if (running.current) return;

            running.current = true;
            action.mutate(next);
        },
    };
};
