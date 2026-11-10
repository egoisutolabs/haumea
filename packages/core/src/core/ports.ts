// The ports the Engine depends on. Adapters (store, Sources, assessor, executor) provide them as Layers.
// They are grouped by concern in `packages/core/src/core/ports/`; this file exports them all.
export {
    Assessment,
    Assessor,
    AssessorError,
    type Candidate,
} from "./ports/assessor.ts";

export {
    Bindings,
    ChannelError,
    Channels,
    Outbox,
    type OutboundMessage,
} from "./ports/channels.ts";

export {
    Executor,
    type Activity,
    type Input,
    type ReportInput,
} from "./ports/executor.ts";

export { PolicySource, Store } from "./ports/store.ts";
