// The names of GitHub things in haumea: the mention of haumea in a text, and the addresses of issues and workflows.
/** The name `@name` that addresses haumea: the login without the `[bot]` suffix of an App. */
export const handleOf = (login: string): string =>
    login.replace(/\[bot\]$/, "");

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");

const mentionPattern = (login: string) =>
    new RegExp(`(^|[^\\w-])@${escape(handleOf(login))}(?![\\w-])`, "i");

/** Whether a text mentions haumea, and the text without the mention. */
export interface Mention {
    readonly mentioned: boolean;
    readonly text: string;
}

/** Read the mention of haumea in a text. */
export const readMention = (text: string, login: string): Mention => {
    const pattern = mentionPattern(login);

    // The mention goes with the spaces after it, so "@haumea please" reads as "please".
    const removal = new RegExp(`${pattern.source}[ \\t]*`, "gi");

    return {
        mentioned: pattern.test(text),
        text: text.replace(removal, "$1").trim(),
    };
};

/** The Thread key and the Channel address of an issue or pull request: `owner/name#number`. */
export const issueAddress = (repo: string, number: number): string =>
    `${repo}#${number}`;

/** An issue or pull request of a repository. */
export interface IssueTarget {
    readonly repo: string;
    readonly number: number;
}

/** Read an address `owner/name#number` back. */
export const parseAddress = (address: string): IssueTarget | undefined => {
    const match = /^([^/\s]+\/[^#\s]+)#(\d+)$/.exec(address);

    return match?.[1] === undefined || match[2] === undefined
        ? undefined
        : { repo: match[1], number: Number(match[2]) };
};

/** The Thread key of a check of another app on a branch, without the Source id: `owner/name:check:<name>@<branch>`. */
export const checkThread = (
    repo: string,
    name: string,
    branch: string
): string => `${repo}:check:${name}@${branch}`;

/** The Thread key of a workflow on a branch, without the Source id: `owner/name:workflow:<id>@<branch>`. */
export const workflowThread = (
    repo: string,
    workflowId: number,
    branch: string
): string => `${repo}:workflow:${workflowId}@${branch}`;
