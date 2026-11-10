// Every Source kind an installed haumea has: the runtime's own and the ones of the bundled plugin packages.
import { KINDS as OWN } from "@haumea/core/sources/catalog.ts";
import type { SourceKind } from "@haumea/core/sources/kind.ts";
import { DatadogKind } from "@haumea/datadog";
import { GithubKind } from "@haumea/github";
import { TeamsKind } from "@haumea/teams";
import { WebhookKind } from "@haumea/webhook";

export const KINDS: ReadonlyArray<SourceKind> = [
    TeamsKind,
    DatadogKind,
    WebhookKind,
    GithubKind,
    ...OWN,
];
