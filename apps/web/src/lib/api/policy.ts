// Owns Policy configuration and revision contracts.

/** Identifies a person or bot in the Policy. */
export interface Listed {
    id: string;
    name?: string;
}

/** Defines how a Source admits messages in one place. */
export interface AdmissionRow {
    listedUnaddressed?: string;
    unlistedAddressed?: string;
    unlistedUnaddressed?: string;
}

/** Defines the allowed people, bots, and admission of one Source. */
export interface SourcePolicy {
    allowed: Listed[];
    bots: Listed[];
    admission: Record<string, AdmissionRow>;
}

/** Defines one kind of work the Policy may start. */
export interface Rule {
    id: string;
    name: string;
    enabled: boolean;
    instruction: string;
    tools?: string[];
    when?: {
        source?: string | string[];
        row?: string | string[];
        signal?: string;
        meta?: Record<string, string>;
    };
}

/** Assigns a tier to a tool name and argument patterns. */
export interface ToolRule {
    tool: string;
    args?: Record<string, string>;
    tier: string;
}

/** Describes a displayed tool tier and its matching rule. */
export interface ToolTierView {
    tier: string;
    rule?: string;
    when?: Record<string, string>;
}

/** The Policy: the accept mode, the rules, each Source's part, and the tool rules in their order. */
export interface PolicyConfig {
    mode: string;
    rules: Rule[];
    sources: Record<string, SourcePolicy>;
    tools: ToolRule[];
}

/** One saved revision of the Policy. */
export interface PolicyRevision {
    revision: number;
    version: string;
    by: string;
    at: number;
    policy: PolicyConfig;
}

/** The Policy in force, the version of the config file's Policy, and the newest revisions. */
export interface PolicyState extends PolicyRevision {
    fileVersion: string;
    history: PolicyRevision[];
}
