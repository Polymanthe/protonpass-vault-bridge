# syntax=docker/dockerfile:1

# Proton's official CLI, pinned and checked against the checksums Proton publishes in
# https://proton.me/download/pass-cli/versions.json. Upgrade the version and both checksums
# together, after `task test:proton`.
FROM debian:bookworm-slim AS pass-cli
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

FROM oven/bun:1.3.13 AS base
WORKDIR /app
COPY --from=pass-cli /usr/local/bin/pass-cli /usr/local/bin/pass-cli
# pass-cli verifies Proton's certificates with the system's.
COPY --from=pass-cli /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY package.json bun.lock ./

# Used by `task test:proton` only.
FROM base AS proton-test
RUN bun install --frozen-lockfile
COPY tsconfig.json ./
COPY src src
COPY test test
USER bun
CMD ["bun", "test", "./test/proton/pass-cli.proton.ts"]
