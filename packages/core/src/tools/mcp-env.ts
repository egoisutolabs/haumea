// The environment of a tool server: the `env:NAME` values of its config, and what a child process inherits.

/**
 * The variables of haumea's own environment that a tool server started as a child gets: what a program needs to
 * run and to reach the network. Nothing else, so haumea's secrets (the model key, the Sources' tokens and webhook
 * secrets) do not go to every tool server. A server gets a secret only when the config's `env` names it.
 */
export const INHERITED_ENV: ReadonlyArray<string> = [
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "TZ",
    "TMPDIR",
    "TMP",
    "TEMP",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
];

/** The environment of a child tool server: the inherited basics, then the config's `env` over them. */
export const childEnv = (
    own: Readonly<Record<string, string | undefined>>,
    configured: Readonly<Record<string, string>>
) => ({
    ...Object.fromEntries(
        INHERITED_ENV.flatMap((name) => {
            const value = own[name];

            return value === undefined ? [] : [[name, value]];
        })
    ),
    ...configured,
});

/** The values of a server's `env` or `headers`: a value `env:NAME` reads the environment variable NAME. */
export const resolveEnv = (
    values: Readonly<Record<string, string>>
): Record<string, string> =>
    Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
            key,
            value.startsWith("env:")
                ? (process.env[value.slice(4)] ?? "")
                : value,
        ])
    );
