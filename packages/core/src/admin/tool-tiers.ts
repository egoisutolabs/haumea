// The tiers a tool can get under a Policy, as Settings shows them next to each tool.
import type { AgentTool } from "../agent/tool.ts";
import type { PolicyConfig } from "../core/policy/config.ts";
import { globMatches } from "../core/policy/tools.ts";

/**
 * The tiers a tool can get, in the order the Policy tries its rules: each rule whose name pattern matches, up to the
 * first one without argument patterns (it matches every call). With no such rule, a call that none matches does not
 * run: the last entry is `deny` with no rule.
 */
export const tiersOf = (policy: PolicyConfig, tool: AgentTool) => {
    const matching = policy.tools.filter((rule) =>
        globMatches(rule.tool, tool.name)
    );

    const end = matching.findIndex((rule) => rule.args === undefined);
    const tried = end === -1 ? matching : matching.slice(0, end + 1);

    const tiers = tried.map((rule) => ({
        tier: rule.tier,
        rule: rule.tool,
        when: rule.args,
    }));

    return end === -1
        ? [
              ...tiers,
              {
                  tier: "deny" as const,
                  rule: undefined,
                  when: undefined,
              },
          ]
        : tiers;
};
