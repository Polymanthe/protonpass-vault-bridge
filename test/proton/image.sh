#!/bin/sh
# Starts the final image from compose.yaml, against the BridgeContract vault, and checks it from
# another container. Run by `task test:image`.
set -eu
cd "$(dirname "$0")/../.."

BRIDGE_TOKEN=$(openssl rand -hex 32)
PROTON_VAULT_NAME=BridgeContract
export BRIDGE_TOKEN PROTON_VAULT_NAME
unset KV_MOUNT CACHE_TTL_SECONDS
network=dokploy-secrets
compose() { docker compose --project-name protonpass-vault-bridge-test --env-file /dev/null "$@"; }

created_network=
if ! docker network inspect "$network" >/dev/null 2>&1; then
  docker network create "$network" >/dev/null
  created_network=1
fi
cleanup() {
  status=$?
  [ "$status" -eq 0 ] || compose logs bridge || true
  compose down --timeout 5 >/dev/null 2>&1 || true
  [ -z "$created_network" ] || docker network rm "$network" >/dev/null || true
}
trap cleanup EXIT

compose up --build --detach --wait

check() {
  description=$1
  shift
  if "$@" >/dev/null 2>&1; then
    echo "ok   $description"
  else
    echo "FAIL $description"
    exit 1
  fi
}
fails() { ! "$@"; }
in_bridge() { compose exec -T bridge "$@"; }
# From another container, through the name that Dokploy will use.
client() {
  docker run --rm --network "$1" --env BRIDGE_TOKEN --entrypoint bun protonpass-vault-bridge -e '
    const response = await fetch("http://protonpass-vault-bridge:8200/v1/secret/data/apps/n8n", {
      headers: { "X-Vault-Token": process.env.BRIDGE_TOKEN },
      signal: AbortSignal.timeout(14_000),
    });
    const body = await response.json();
    process.exit(body.data?.data?.DB_PASSWORD === "fake-password-2" ? 0 : 1);
  '
}

check "reads a secret from the real vault" client "$network"
check "is out of reach from another network" fails client bridge
check "does not run as root" in_bridge sh -c '[ "$(id -u)" -ne 0 ]'
check "cannot change its own code" in_bridge sh -c '! touch /app/src/app.ts'
check "cannot write outside /tmp" in_bridge sh -c '! touch /home/bun/file'
check "has no Linux capability" in_bridge sh -c 'grep -q "^CapEff:[[:space:]]*0*$" /proc/self/status'
check "logs no token" sh -c '! docker compose --project-name protonpass-vault-bridge-test --env-file /dev/null logs bridge | grep -e "$BRIDGE_TOKEN" -e "pst_"'
echo "All checks passed"
