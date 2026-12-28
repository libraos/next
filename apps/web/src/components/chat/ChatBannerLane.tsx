import { libraosCreditsRefusal, libraosSignInEnded } from "@t3tools/contracts/libraosGateway";
import { libraosNoModelsRefusal } from "@t3tools/contracts/libraosTeams";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProviderFailureClass } from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { Dispatch, SetStateAction } from "react";
import { LibraosCreditsThreadError } from "../agentd/LibraosCreditsThreadError";
import { LibraosNoModelsThreadError } from "../agentd/LibraosNoModels";
import { LibraosSignInEndedThreadError } from "../agentd/LibraosSignInEnded";
import {
  dismissProviderStatusBannerForSession,
  ProviderStatusBanner,
} from "./ProviderStatusBanner";
import { dismissThreadErrorBannerForSession, ThreadErrorBanner } from "./ThreadErrorBanner";

/**
 * The banners pinned above the timeline. The dismiss handlers are built here from plain
 * values, so a ChatView render that changes neither banner leaves both cached.
 */
export function ChatBannerLane(props: {
  environmentId: EnvironmentId;
  providerStatus: ServerProvider | null;
  providerStatusDismissalKey: string | null;
  onOpenProviderSetup: (instanceId: ProviderInstanceId) => void;
  threadId: ThreadId;
  threadError: string | null;
  threadErrorProvider: string | null;
  threadErrorClass: OrchestrationV2ProviderFailureClass | null;
  threadErrorCode: string | null;
  threadErrorInstanceId: string | null;
  threadErrorBannerKey: string | null;
  onRetryThreadError: (() => void) | null;
  threadErrorRetrying: boolean;
  setThreadError: (threadId: ThreadId | null, error: string | null) => void;
  setThreadErrorBannerDismissTick: Dispatch<SetStateAction<number>>;
}) {
  const {
    providerStatus,
    providerStatusDismissalKey,
    onOpenProviderSetup,
    threadId,
    threadError,
    threadErrorClass,
    threadErrorCode,
    threadErrorBannerKey,
    setThreadError,
    setThreadErrorBannerDismissTick,
  } = props;
  const dismissThreadError = () => {
    setThreadError(threadId, null);
    dismissThreadErrorBannerForSession(threadErrorBannerKey);
    setThreadErrorBannerDismissTick((tick) => tick + 1);
  };
  const creditsRefusal = libraosCreditsRefusal(props.threadErrorInstanceId, threadError);
  const noModelsRefusal = libraosNoModelsRefusal(props.threadErrorInstanceId, threadError);
  return (
    <div className="chat-banner-lane pointer-events-none absolute top-0 z-30 flex flex-col">
      <ProviderStatusBanner
        environmentId={props.environmentId}
        status={providerStatus}
        onDismiss={() => dismissProviderStatusBannerForSession(providerStatusDismissalKey)}
        onOpenProviderSetup={onOpenProviderSetup}
      />
      {noModelsRefusal !== null ? (
        <LibraosNoModelsThreadError
          environmentId={props.environmentId}
          refusal={noModelsRefusal}
          onDismiss={dismissThreadError}
        />
      ) : threadError !== null && libraosSignInEnded(props.threadErrorInstanceId, threadError) ? (
        <LibraosSignInEndedThreadError
          environmentId={props.environmentId}
          error={threadError}
          provider={props.threadErrorProvider}
          onDismiss={dismissThreadError}
        />
      ) : creditsRefusal === null ? (
        <ThreadErrorBanner
          error={threadError}
          provider={props.threadErrorProvider}
          errorClass={threadErrorClass}
          errorCode={threadErrorCode}
          onDismiss={dismissThreadError}
        />
      ) : (
        <LibraosCreditsThreadError
          environmentId={props.environmentId}
          refusal={creditsRefusal}
          message={threadError}
          provider={props.threadErrorProvider}
          onRetry={props.onRetryThreadError}
          retrying={props.threadErrorRetrying}
          onDismiss={dismissThreadError}
        />
      )}
    </div>
  );
}
