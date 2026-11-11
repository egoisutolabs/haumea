// The defaults of the configuration: the assessment and the agent settings as haumea runs with them.
import { join } from "node:path";
import { PACKAGE_ROOT } from "./home.ts";
import { DEFAULT_CODE_SETTINGS } from "../executor/code-sandbox.ts";
import { DEFAULT_DELEGATE_SETTINGS } from "../executor/delegate-tool.ts";
import type { HaumeaConfigValue } from "./config-schema.ts";

/** The assessment settings with their defaults. */
export const assessmentOf = (config: HaumeaConfigValue) => ({
    implementation: config.assessment?.implementation ?? "orchestrator",
    model: config.assessment?.model ?? config.models.assessor,
    prompt:
        config.assessment?.prompt ??
        (config.assessment?.implementation === "model"
            ? join(PACKAGE_ROOT, "prompts", "assessor.md")
            : join(PACKAGE_ROOT, "prompts", "orchestrator.md")),
    timeoutSeconds: config.assessment?.timeoutSeconds ?? 120,
    retries: config.assessment?.retries ?? 1,
    maxTurns: config.assessment?.maxTurns ?? 20,
    maxMessages: config.assessment?.maxMessages ?? 200,
    keepMessages: config.assessment?.keepMessages ?? 40,
});

/** The agent settings with their defaults. */
export const agentsOf = (config: HaumeaConfigValue) => ({
    maxWorkers: config.agents?.maxWorkers ?? 3,
    maxTurns: config.agents?.maxTurns ?? 30,
    maxResultChars: config.agents?.maxResultChars ?? 40_000,
    compactAtTokens: config.agents?.compactAtTokens ?? 120_000,
    keepTokens: config.agents?.keepTokens ?? 20_000,
    prompt: config.agents?.prompt ?? join(PACKAGE_ROOT, "prompts", "worker.md"),
    code: {
        timeoutSeconds:
            config.agents?.code?.timeoutSeconds ??
            DEFAULT_CODE_SETTINGS.timeoutSeconds,
        maxTimeoutSeconds:
            config.agents?.code?.maxTimeoutSeconds ??
            DEFAULT_CODE_SETTINGS.maxTimeoutSeconds,
        maxCalls:
            config.agents?.code?.maxCalls ?? DEFAULT_CODE_SETTINGS.maxCalls,
        maxOutputChars:
            config.agents?.code?.maxOutputChars ??
            DEFAULT_CODE_SETTINGS.maxOutputChars,
    },
    delegate: { ...DEFAULT_DELEGATE_SETTINGS, ...config.agents?.delegate },
});
