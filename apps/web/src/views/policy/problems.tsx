// Owns what stops applying the Policy: the fields that show an error now. A problem of the draft itself comes
// from `problemsOf`; a text that a person is still typing and that is not in the draft yet is told here by its
// field. The save area reads the whole list, so a person cannot apply a Policy that differs from what the page shows.
import {
    createContext,
    type ReactNode,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
} from "react";
import { type Problem, inPageOrder } from "@/lib/policy";

interface Board {
    /** The sentence of each field that shows an error, by the field's key. */
    errors: ReadonlyMap<string, string>;
    report: (key: string, problem: Problem | undefined) => void;
}

const Reports = createContext<Board>({
    errors: new Map(),
    report: () => undefined,
});

/**
 * Tells the editor that this field's text is not what the draft holds, for as long as `problem` is one. The
 * problem is gone when the field is.
 */
export const useTypedProblem = (
    key: string,
    problem: Problem | undefined
): void => {
    const { report } = useContext(Reports);
    const message = problem?.message;
    const section = problem?.section;

    useEffect(() => {
        report(
            key,
            message === undefined || section === undefined
                ? undefined
                : { key, section, message }
        );

        return () => report(key, undefined);
    }, [report, key, message, section]);
};

/** The error of the field named `key`, when the draft has one for it. */
export const useFieldError = (key: string): string | undefined =>
    useContext(Reports).errors.get(key);

/**
 * Collects the problems: those of the draft (`ofDraft`) and those the fields tell. `problems` is in the order of
 * the page; wrap the fields in `board` with `<ProblemBoard>`.
 */
export const useProblems = (ofDraft: readonly Problem[]) => {
    const [typed, setTyped] = useState<ReadonlyMap<string, Problem>>(new Map());

    const report = useCallback<Board["report"]>((key, problem) => {
        setTyped((old) => {
            if (old.get(key)?.message === problem?.message) return old;

            const next = new Map(old);

            if (problem === undefined) next.delete(key);
            else next.set(key, problem);

            return next;
        });
    }, []);

    const problems = useMemo(
        () => inPageOrder([...ofDraft, ...typed.values()]),
        [ofDraft, typed]
    );

    const board = useMemo<Board>(
        () => ({
            errors: new Map(
                problems.map((problem) => [problem.key, problem.message])
            ),
            report,
        }),
        [problems, report]
    );

    return { problems, board };
};

/** Gives the fields inside it the problems, and takes theirs. */
export const ProblemBoard = ({
    board,
    children,
}: {
    board: Board;
    children: ReactNode;
}) => <Reports value={board}>{children}</Reports>;
