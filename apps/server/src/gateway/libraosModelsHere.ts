import * as Context from "effect/Context";
import * as Ref from "effect/Ref";

/**
 * False while the owner of the signed-in Enterprise team has turned off LibraOS models on the team's
 * own computers, this one with them (libraos/cloud#1043). `LibraosGateway` sets it with each read of
 * the plan; LibraOS itself refuses the calls, so this only spares a text one that can't succeed.
 */
export const LibraosModelsHere = Context.Reference<Ref.Ref<boolean>>(
  "t3/gateway/LibraosModelsHere",
  { defaultValue: () => Ref.makeUnsafe(true) },
);
