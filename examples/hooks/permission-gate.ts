// A person must approve a dangerous shell command (a port of pi's permission-gate.ts). The hook fails with a
// tagged refusal, which the host reads as `{ confirm }`.
import { type Api, ConfirmationRequired } from "@haumea/core/plugin";
import { Effect } from "effect";

const DANGEROUS = [
    /\brm\s+(-rf?|--recursive)/i,
    /\bsudo\b/i,
    /\b(chmod|chown)\b.*777/i,
];

export default function permissionGate(haumea: Api) {
    return haumea.plugin({
        name: "permission-gate",
        hooks: haumea.hooks({
            toolCall: ({ call }) => {
                if (call.tool !== "shell_run") return Effect.void;

                const command = String(call.args["command"] ?? "");

                // The host asks the person, and refuses by itself where nobody can be asked. Any other
                // failure of this Effect refuses the call: a check that broke is not a check that passed.
                return DANGEROUS.some((pattern) => pattern.test(command))
                    ? Effect.fail(
                          new ConfirmationRequired({
                              reason: `Dangerous command: ${command}`,
                          })
                      )
                    : Effect.void;
            },
        }),
    });
}
