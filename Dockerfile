# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

# Images are pinned by digest: a tag can be moved to other content. To refresh one, take the digest
# that `docker buildx imagetools inspect <image>:<tag>` prints, then run `task test:image`.

# Proton's official CLI, pinned and checked against the checksums Proton publishes in
# https://proton.me/download/pass-cli/versions.json. Upgrade the version and both checksums
# together, after `task test:proton`.
FROM debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c AS pass-cli
ARG TARGETARCH
ARG PASS_CLI_VERSION=2.8.2
ARG PASS_CLI_SHA256_AMD64=c23dd5acb5acbc66a6a19741c2e3f36080e949c2e753e23ecf4ced95b8cbe555
ARG PASS_CLI_SHA256_ARM64=ea1b91740b65e153b5bda44b1b30fab7a8a98af8be24c290cb2fcd688918e1b1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl
RUN set -eu; \
    case "$TARGETARCH" in \
      amd64) arch=x86_64 sha256="$PASS_CLI_SHA256_AMD64" ;; \
      arm64) arch=aarch64 sha256="$PASS_CLI_SHA256_ARM64" ;; \
      *) echo "Unsupported architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /usr/local/bin/pass-cli \
      "https://github.com/protonpass/pass-cli/releases/download/$PASS_CLI_VERSION/pass-cli-linux-$arch"; \
    echo "$sha256  /usr/local/bin/pass-cli" | sha256sum -c -; \
    chmod 755 /usr/local/bin/pass-cli

FROM oven/bun:1.3.13@sha256:87416c977a612a204eb54ab9f3927023c2a3c971f4f345a01da08ea6262ae30e AS base
WORKDIR /app
COPY --from=pass-cli /usr/local/bin/pass-cli /usr/local/bin/pass-cli
# pass-cli verifies Proton's certificates with the system's.
COPY --from=pass-cli /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt

# --chmod, here and below: a checkout may be readable by its owner only. The files stay owned by
# root, so the containers, which run as "bun", can read them but not change them.
FROM oven/bun:1.3.13@sha256:87416c977a612a204eb54ab9f3927023c2a3c971f4f345a01da08ea6262ae30e AS dependencies
WORKDIR /app
COPY --chmod=555 package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# Used by `task test:proton` only.
FROM base AS proton-test
COPY --chmod=555 package.json bun.lock tsconfig.json ./
RUN bun install --frozen-lockfile
COPY --chmod=555 src src
COPY --chmod=555 test test
USER bun
CMD ["bun", "test", "./test/proton/pass-cli.proton.ts"]

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=dependencies /app/node_modules node_modules
COPY --chmod=555 package.json ./
COPY --chmod=555 src src
USER bun
EXPOSE 8200
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --start-interval=1s --retries=3 \
  CMD ["bun", "-e", "process.exit((await fetch(`http://127.0.0.1:${process.env.PORT || 8200}/healthz`)).ok ? 0 : 1)"]
CMD ["bun", "src/entry.bun.ts"]
