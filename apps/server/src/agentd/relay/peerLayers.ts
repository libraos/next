import * as Layer from "effect/Layer";

import * as PeerLinks from "../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../peer/PeerMcpClient.ts";
import * as PeerRelay from "./peerRelay.ts";

/** Calls to linked peers, which also reach a cloud workspace at its relay address. */
export const layerPeerHttpClient = PeerRelay.layerHttpClient.pipe(
  Layer.provideMerge(PeerRelay.layer),
);

/**
 * Links to other environments and the calls over them: one instance of each for clients, agents,
 * workflows and moves. Layers memoize by reference and the first one built wins, so nothing in the
 * server may provide `PeerLinks.layer` or `PeerMcpClient.layer` another way (core#2174).
 */
export const layerPeerLinks = PeerLinks.layer.pipe(Layer.provideMerge(layerPeerHttpClient));
export const layerPeerCalls = PeerMcpClient.layer.pipe(Layer.provideMerge(layerPeerLinks));
