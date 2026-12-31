import { describeSecretSource } from "./contract/secret-source.contract.ts";
import { InMemorySecretSource } from "./fakes/in-memory-secret-source.ts";
import { bridgeTestVault } from "./fakes/secrets.ts";

describeSecretSource("InMemorySecretSource", {
  filled: () => new InMemorySecretSource(bridgeTestVault),
  empty: () => new InMemorySecretSource(),
  failing: (kind) => new InMemorySecretSource([], kind),
  hanging: () => Object.assign(new InMemorySecretSource(), { hanging: true }),
});
