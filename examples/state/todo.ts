// A todo list the agent keeps, with a command that reads the same store from another process (a port of pi's
// todo.ts). The plugin's data is the service PluginData, and its store answers Effects.
import { type Api, CurrentCommand, PluginData } from "@haumea/core/plugin";
import { Effect, Schema } from "effect";

const Todo = Schema.Struct({ text: Schema.String, ticket: Schema.String });
const decodeTodo = Schema.decodeUnknownEffect(Todo);

export default function todo(haumea: Api) {
    // One JSON file in the plugin's data directory. The serving process writes it; `haumea todos` reads it.
    const todos = Effect.map(PluginData, (data) => data.store("todos"));

    return haumea.plugin({
        name: "todo",
        tools: [
            haumea.tool({
                name: "todo_add",
                description: "Add a todo.",
                parameters: haumea.args({ text: "string" }),
                // No `changedNothing`: a store that failed while it wrote may hold the entry. The host
                // records such a call as an unknown outcome, and the agent may add it again under its key.
                run: ({ text }) =>
                    Effect.gen(function* () {
                        const call = yield* haumea.ToolCall;
                        const ticket = yield* haumea.CurrentTicket;

                        // The call id is the key: a call that runs again replaces its own entry.
                        yield* (yield* todos).set(call.id, {
                            text,
                            ticket: ticket.id,
                        });

                        return `Added: ${text}`;
                    }),
            }),
        ],
        commands: [
            haumea.command({
                name: "todos",
                description: "Show the todos.",
                run: () =>
                    Effect.gen(function* () {
                        const command = yield* CurrentCommand;
                        const entries = yield* (yield* todos).entries;

                        yield* command.say(`${entries.length} todos`);

                        for (const [, stored] of entries) {
                            const item = yield* decodeTodo(stored);

                            yield* command.say(
                                `- ${item.text} (${item.ticket})`
                            );
                        }
                    }),
            }),
        ],
    });
}
