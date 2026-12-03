import { WS_METHODS } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  acknowledgeRpcRequest,
  type SlowRpcAckRequest,
  subscribeSlowRpcAckRequests,
  trackRpcRequestSent,
} from "./requestLatencyState";

describe("slow request warnings", () => {
  let slow: ReadonlyArray<SlowRpcAckRequest> = [];
  let unsubscribe = () => {};

  beforeEach(() => {
    vi.useFakeTimers();
    unsubscribe = subscribeSlowRpcAckRequests((requests) => {
      slow = requests;
    });
  });

  afterEach(() => {
    for (const request of slow) acknowledgeRpcRequest(request.requestId);
    unsubscribe();
    vi.useRealTimers();
  });

  it("does not call a LibraOS sign-in slow while it waits for the person to approve it", () => {
    trackRpcRequestSent("sign-in", WS_METHODS.libraosGatewaySignInWait);
    vi.advanceTimersByTime(10 * 60_000);
    expect(slow).toEqual([]);
  });

  it("still calls other requests slow", () => {
    trackRpcRequestSent("status", WS_METHODS.relayHostStatus);
    vi.advanceTimersByTime(15_000);
    expect(slow.map((request) => request.tag)).toEqual([WS_METHODS.relayHostStatus]);
    acknowledgeRpcRequest("status");
    expect(slow).toEqual([]);
  });
});
