import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";

import { ProviderInstanceRegistryMutator } from "../provider/ProviderInstanceRegistryMutator.ts";
import { GATEWAY_INSTANCE_IDS } from "./gatewaySetup.ts";
import { LibraosGateway } from "./LibraosGateway.ts";

// The Gateway Claude agent stores no key, so a new key with the same models leaves its config
// equal and the registry keeps it, with Claude processes still sending the old key. A rebuild
// ends their sessions and probes again; the next turn launches with the connected key.
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const gateway = yield* LibraosGateway;
    const mutator = yield* ProviderInstanceRegistryMutator;
    const changes = yield* gateway.subscribeKeyChanges;
    yield* PubSub.take(changes).pipe(
      Effect.andThen(mutator.rebuild([GATEWAY_INSTANCE_IDS.claude])),
      Effect.forever,
      Effect.forkScoped,
    );
  }),
);
