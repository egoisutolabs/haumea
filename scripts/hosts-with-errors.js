// @script: {"description": "The hosts of a service with errors in its recent logs.", "args": {"type": "object", "properties": {"service": {"type": "string"}}, "required": ["service"]}}
const logs = JSON.parse(
    await tools.datadog_search_logs({
        query: `service:${args.service} status:error`,
    })
);

const byHost = {};

for (const row of logs) byHost[row.host] = (byHost[row.host] ?? 0) + 1;

return Object.entries(byHost).map(([host, errors]) => ({ host, errors }));
