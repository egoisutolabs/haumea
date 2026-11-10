// The plugins that come with the `haumea` command: one package for each provider. They load the same way as a plugin
// file of a person's setup, and the runtime knows none of them by name.
import type { Bundled } from "@haumea/core/plugins/load.ts";
import datadog from "@haumea/datadog";
import github from "@haumea/github";
import teams from "@haumea/teams";
import webhook from "@haumea/webhook";

export const BUNDLED: ReadonlyArray<Bundled> = [
    { name: "@haumea/teams", plugin: teams },
    { name: "@haumea/datadog", plugin: datadog },
    { name: "@haumea/webhook", plugin: webhook },
    { name: "@haumea/github", plugin: github },
];
