// Check the tool rules a test gives with the Policy's own schema, so a typing mistake cannot make a test pass.
import { Predicate, Schema } from "effect";
import {
    type PolicyConfig,
    ToolRule,
    ToolTier,
} from "../../core/policy/config.ts";

const TIERS = ToolTier.literals;

const decodeRules = Schema.decodeUnknownResult(Schema.Array(ToolRule), {
    onExcessProperty: "error",
});

/** The four tiers in a sentence: `read, auto, confirm and deny`. */
const tierList = `${TIERS.slice(0, -1).join(", ")} and ${TIERS.at(-1)}`;

/**
 * The tool rules of a test's `policy`, checked as the config checks them. A rule with a tier that does not exist
 * throws: the message names the rule, the wrong tier and the four real ones. A plain JavaScript test has no
 * types, so without this check `tier: "write"` would run the tool.
 */
export const checkedToolRules = (
    policy: Pick<PolicyConfig, "tools">
): PolicyConfig["tools"] => {
    // A test in plain JavaScript can pass anything here, whatever the type says.
    const given: unknown = Predicate.hasProperty(policy, "tools")
        ? policy.tools
        : undefined;

    if (!Array.isArray(given))
        throw new TypeError(
            'The test\'s policy needs `tools`: a list of rules such as { tool: "rota_*", tier: "read" }.'
        );

    for (const [index, rule] of given.entries()) {
        const tier: unknown = Predicate.hasProperty(rule, "tier")
            ? rule.tier
            : undefined;

        if (!TIERS.some((known) => known === tier))
            throw new TypeError(
                `The tool rule policy.tools[${index}] has the tier ${JSON.stringify(tier)}, which does not exist. The tiers are ${tierList}.`
            );
    }

    const checked = decodeRules(given);

    if (checked._tag === "Failure")
        throw new TypeError(
            `The tool rules of the test's policy are not valid: ${checked.failure.message.replace("\n  at ", " at policy.tools")}. A rule is { tool, tier } with an optional args record of texts.`
        );

    return checked.success;
};
