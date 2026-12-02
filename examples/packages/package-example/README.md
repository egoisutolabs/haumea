<!-- Owns setup and publication instructions for the generated plugin package. -->

# package-example

Generated with `haumea plugin new package-example --package examples/packages/package-example`;
the generated code has only formatting changes.

A Source and a tool for haumea. Edit src/index.ts for your provider.

Run npm install, npm run typecheck, npm test, and npm run build.
The package uses the public @haumea/core/plugin and @haumea/core/testing entries.
Keep effect compatible with the version your haumea runs.

Publish the package to your npm registry with npm publish. Then install it into a home:

```sh
HAUMEA_HOME=~/.config/haumea haumea plugin add package-example
haumea plugin list
haumea source add package-example oncall
haumea secret set ONCALL_SECRET
haumea policy tool plugin_package_example_echo read
haumea doctor
```

Source setup writes an env:ONCALL_SECRET reference and an empty admission policy.
Set your Policy before accepting events. Send events to /sources/oncall with the
x-haumea-token header. Every tool call still needs its own Policy rule.
Restart haumea to load the plugin. Use haumea plugin disable package-example to turn it off.
