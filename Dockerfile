# haumea as one image: the release (the command, the runtime, the Source plugins, the built dashboard).
# Build:  docker build -t haumea .
# Run:    docker run -v ~/.config/haumea:/data -p 3978:3978 haumea
# /data is the home directory: the config, the secrets, the plugins and the state (state/haumea.db).

FROM node:22-slim AS build
RUN corepack enable
WORKDIR /repo
# The manifests first, so a change of code does not install the packages again.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY apps/cli/package.json apps/cli/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY sources/datadog/package.json sources/datadog/
COPY sources/github/package.json sources/github/
COPY sources/teams/package.json sources/teams/
COPY sources/webhook/package.json sources/webhook/
# The examples are a project of the workspace (pnpm-workspace.yaml) and an importer of the lockfile: their manifest
# is here so that the frozen install sees every project the lockfile names. Their files are not in the image, and
# they have no build.
COPY examples/package.json examples/
RUN pnpm install --frozen-lockfile
COPY tools ./tools
COPY apps ./apps
COPY packages ./packages
COPY sources ./sources
RUN pnpm release

FROM node:22-slim
ENV NODE_ENV=production \
    HAUMEA_HOME=/data
WORKDIR /app
COPY --from=build /repo/release/haumea ./
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data

# The Sources' port. The dashboard (3979) listens on the loopback address inside the container only:
# reach it with `kubectl port-forward` or `docker exec`, never by publishing the port.
EXPOSE 3978
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
    CMD node -e "fetch('http://127.0.0.1:3978/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# `docker run haumea <command>` runs a command of haumea, such as `init` or `doctor`. With no command it serves.
ENTRYPOINT ["node", "bin/haumea.mjs"]
CMD ["serve"]
