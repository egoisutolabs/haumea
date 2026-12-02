// Owns the Models and limits tab of Settings: each model with its health and its use since the start, the
// limits of the agents with what they hold now, and the process's own values. Every value names its key in the
// config file and where it comes from.
import { useQuery } from "@tanstack/react-query";
import { type ReactNode } from "react";
import { Code } from "@/components/list-states";
import { Fact, Facts } from "@/components/open-rows";
import { State } from "@/components/state";
import { Meter } from "@/components/ui/meter";
import { Row, RowList } from "@/components/work-row";
import { type Health, type Settings, type UsageCount, api } from "@/lib/api";
import { compact, span } from "@/lib/format";
import { Block } from "@/views/settings/block";
import { From } from "@/views/settings/origin";
import { CopyButton } from "@/components/copy";

/**
 * One value as a line of a reference: what it is, the value, and where it comes from as one word (the file, a
 * secret, haumea's default). The key of the config file is under the label, with its copy button: a person who
 * changes the value needs the key, and nobody needs the same sentence under every line.
 */
const Value = ({
    data,
    label,
    name,
    children,
    extra,
}: {
    data: Settings;
    label: string;
    /** The key in the config file. */
    name: string;
    children: ReactNode;
    /** What stands under the value, such as a meter. */
    extra?: ReactNode;
}) => (
    <div
        data-slot="setting"
        className="grid grid-cols-[minmax(0,1fr)_minmax(0,14rem)_7rem] items-baseline gap-x-4 gap-y-0.5 border-b border-line py-2 last:border-0 max-sm:grid-cols-1"
    >
        <dt className="min-w-0">
            <span className="block text-base">{label}</span>
            <span className="flex items-center gap-1 text-xs text-ink-3">
                <code className="truncate font-mono">{name}</code>
                <CopyButton
                    value={name}
                    label={`Copy the config key ${name}`}
                />
            </span>
        </dt>
        <dd className="min-w-0 font-mono text-sm break-words">
            {children}
            {extra !== undefined && (
                <span className="mt-1.5 block font-sans">{extra}</span>
            )}
        </dd>
        <dd className="text-sm text-ink-2 sm:text-right">
            <From origin={data.origins?.[name]} />
        </dd>
    </div>
);

/** A list of values with its three columns named one time, above the lines. */
const Values = ({
    label,
    children,
}: {
    label: string;
    children: ReactNode;
}) => (
    <div>
        <div
            aria-hidden="true"
            className="grid grid-cols-[minmax(0,1fr)_minmax(0,14rem)_7rem] gap-x-4 border-b border-line pb-1 text-xs text-ink-3 max-sm:hidden"
        >
            <span>Setting</span>
            <span>Value</span>
            <span className="text-right">From</span>
        </div>
        <dl aria-label={label}>{children}</dl>
    </div>
);

/** How a model is, from the health board: it answers, or what its part says. */
const ModelState = ({ health }: { health: Health | undefined }) =>
    health === undefined ? (
        <State tone="quiet">not asked yet</State>
    ) : (
        <State family="health" state={health.state} />
    );

/** The use of one model since haumea started: its requests, with the failed ones as a meter. */
const ModelUse = ({ count }: { count: UsageCount | undefined }) =>
    count === undefined || count.calls === 0 ? (
        <span className="block text-sm text-ink-3">
            No request since haumea started.
        </span>
    ) : (
        <span className="block max-w-sm space-y-1 pt-1">
            <Meter
                label="Failed requests since the start"
                value={count.failed}
                max={count.calls}
            />
            <span className="block text-xs text-ink-3">
                {compact(count.inputTokens)} tokens in,{" "}
                {compact(count.outputTokens)} out
            </span>
        </span>
    );

/** The two models, each as a row with its health and its use. */
const Models = ({ data }: { data: Settings }) => {
    const overview = useQuery({
        queryKey: ["overview"],
        queryFn: api.overview,
        refetchInterval: 3000,
    });

    const usage = useQuery({
        queryKey: ["usage"],
        queryFn: api.usage,
        refetchInterval: 5000,
    });

    const roles = [
        {
            role: "worker",
            label: "Model for the work",
            model: data.models.worker,
            name: "models.worker",
        },
        {
            role: "assessor",
            label: "Model that judges requests",
            model: data.models.assessor,
            name:
                data.origins?.["assessment.model"]?.written === true
                    ? "assessment.model"
                    : "models.assessor",
        },
    ];

    const shared = data.models.worker === data.models.assessor;

    return (
        <Block
            title="Models"
            hint={
                shared
                    ? "One model does the work and judges requests, so the two rows count the same requests."
                    : undefined
            }
        >
            <RowList aria-label="Models">
                {roles.map(({ role, label, model, name }) => {
                    const health = overview.data?.health[`model: ${role}`];

                    return (
                        <Row
                            key={role}
                            whole
                            state={<ModelState health={health} />}
                            title={
                                <>
                                    {label}{" "}
                                    <code className="font-mono text-[0.93em] text-ink-2">
                                        {model}
                                    </code>
                                </>
                            }
                            line={
                                <span className="block space-y-1 whitespace-normal">
                                    {health !== undefined &&
                                        health.state !== "ok" && (
                                            <span className="block font-mono text-xs break-words text-fault">
                                                {health.detail} (for{" "}
                                                {span(
                                                    Date.now() - health.since
                                                )}
                                                )
                                            </span>
                                        )}
                                    <ModelUse
                                        count={usage.data?.models[model]}
                                    />
                                    <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-ink-3">
                                        <code className="font-mono">
                                            {name}
                                        </code>
                                        <CopyButton
                                            value={name}
                                            label={`Copy the config key ${name}`}
                                        />
                                        <From origin={data.origins?.[name]} />
                                    </span>
                                </span>
                            }
                        />
                    );
                })}
                <Row
                    whole
                    state={<span className="text-sm text-ink-2">endpoint</span>}
                    title={
                        <code className="font-mono text-[0.93em]">
                            {data.models.endpoint}
                        </code>
                    }
                    line={
                        <span
                            data-slot="endpoint-origin"
                            className="block text-xs whitespace-normal text-ink-3"
                        >
                            <span className="flex flex-wrap items-center gap-x-1.5">
                                <code className="font-mono">models.url</code>
                                <CopyButton
                                    value="models.url"
                                    label="Copy the config key models.url"
                                />
                                <From origin={data.origins?.["models.url"]} />
                            </span>
                        </span>
                    }
                />
            </RowList>
        </Block>
    );
};

/** Shows the models, the limits, the judging, the process, the schedules and the services. */
export const ModelsTab = ({ data }: { data: Settings }) => {
    const overview = useQuery({
        queryKey: ["overview"],
        queryFn: api.overview,
        refetchInterval: 3000,
    });

    const working = overview.data?.counts.worker;

    return (
        <div className="space-y-8">
            <p className="max-w-measure text-sm text-ink-2">
                Read when haumea starts. To change a value, set its key in the
                config file, or its secret with{" "}
                <Code>haumea secret set NAME</Code>, and start haumea again.
            </p>
            <Models data={data} />
            <Block title="Limits of the agents">
                <Values label="Limits of the agents">
                    <Value
                        data={data}
                        label="Agents at one time"
                        name="agents.maxWorkers"
                        extra={
                            working === undefined ? undefined : (
                                <span className="block max-w-sm">
                                    <Meter
                                        label="Working now"
                                        value={Math.min(
                                            working,
                                            data.agents.maxWorkers
                                        )}
                                        max={data.agents.maxWorkers}
                                    />
                                </span>
                            )
                        }
                    >
                        {data.agents.maxWorkers}
                    </Value>
                    <Value
                        data={data}
                        label="Model turns in one run"
                        name="agents.maxTurns"
                    >
                        {data.agents.maxTurns}
                    </Value>
                    <Value
                        data={data}
                        label="Characters kept of one tool result"
                        name="agents.maxResultChars"
                    >
                        {data.agents.maxResultChars.toLocaleString()}
                    </Value>
                    <Value
                        data={data}
                        label="Summarize the history above"
                        name="agents.compactAtTokens"
                    >
                        {data.agents.compactAtTokens.toLocaleString()} tokens
                    </Value>
                    <Value
                        data={data}
                        label="Newest part kept as it is"
                        name="agents.keepTokens"
                    >
                        {data.agents.keepTokens.toLocaleString()} tokens
                    </Value>
                    <Value
                        data={data}
                        label="A script: most seconds"
                        name="agents.code.timeoutSeconds"
                    >
                        {data.agents.code["timeoutSeconds"]} s
                    </Value>
                    <Value
                        data={data}
                        label="A script: most tool calls"
                        name="agents.code.maxCalls"
                    >
                        {data.agents.code["maxCalls"]}
                    </Value>
                </Values>
            </Block>
            <Block
                title="Judging of messages"
                hint="How haumea decides what a new message becomes."
            >
                <Values label="Judging of messages">
                    {Object.entries(data.assessment).map(([key, value]) => (
                        <Value
                            key={key}
                            data={data}
                            label={JUDGING.get(key) ?? key}
                            name={`assessment.${key}`}
                        >
                            {value}
                        </Value>
                    ))}
                </Values>
            </Block>
            <Block title="Process">
                <Values label="Process">
                    <Value
                        data={data}
                        label="Port of the Sources"
                        name="http.port"
                    >
                        {data.runtime.port}
                    </Value>
                    <Value
                        data={data}
                        label="Port of this dashboard (loopback)"
                        name="http.adminPort"
                    >
                        {data.runtime.adminPort}
                    </Value>
                    <Value data={data} label="State file" name="state.path">
                        {data.runtime.state}
                    </Value>
                </Values>
            </Block>
            {data.schedules.length > 0 && (
                <Block
                    title="Schedules"
                    hint={
                        <>
                            Work that starts by the clock. They are under{" "}
                            <Code>schedules</Code> in the config file.
                        </>
                    }
                >
                    <Facts aria-label="Schedules">
                        {data.schedules.map((schedule) => (
                            <Fact
                                key={schedule.id}
                                label={<Code>{schedule.id}</Code>}
                                under={schedule.text}
                            >
                                <span className="font-mono text-sm">
                                    {schedule.cron} {schedule.tz ?? ""}
                                </span>
                            </Fact>
                        ))}
                    </Facts>
                </Block>
            )}
            {data.services.length > 0 && (
                <Block
                    title="Services the team maintains"
                    hint={
                        <>
                            They are under <Code>services</Code> in the config
                            file.
                        </>
                    }
                >
                    <Facts aria-label="Services the team maintains">
                        {data.services.map((service) => (
                            <Fact
                                key={service.name}
                                label={<Code>{service.name}</Code>}
                                under={service.description}
                            >
                                <span className="font-mono text-sm break-all">
                                    {service.repo ?? ""}
                                </span>
                            </Fact>
                        ))}
                    </Facts>
                </Block>
            )}
        </div>
    );
};

/** The words for the keys of the judging. A key without words shows as it is. */
const JUDGING = new Map([
    ["implementation", "Who judges"],
    ["timeoutSeconds", "Most seconds for one judgment"],
    ["retries", "Tries after a failure"],
    ["maxTurns", "Model turns in one judgment"],
    ["maxMessages", "Messages kept of its history"],
    ["keepMessages", "Newest messages kept as they are"],
]);
