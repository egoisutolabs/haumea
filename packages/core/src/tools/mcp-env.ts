// The environment of a tool server that is a child process: what it inherits, and the `env` of its config over it.
// An `env:NAME` value of the config is filled when the config is read (`app/config-env.ts`), where a variable that
// is not set stops the start; here every value is already the text to use.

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
