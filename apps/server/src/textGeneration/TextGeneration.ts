import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  isWorkspaceGatewayInstanceId,
  listsGatewayCatalog,
} from "@t3tools/contracts/customGateway";
import { TextGenerationError } from "@t3tools/contracts/git";
import {
  isLibraosGatewayInstanceId,
  isLibraosModelsOffRefusal,
} from "@t3tools/contracts/libraosGateway";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { isProviderAvailable, isProviderTextGenerationCapable } from "@t3tools/contracts/server";
import { resolveProjectProviderInstanceEnabled } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import { fallbackTextGenerationModelSelection } from "@t3tools/shared/serverSettings";
import {
  isListedByWorkspaceGateway,
  isOnWorkspaceGateway,
} from "@t3tools/shared/workspaceTextModels";
import { plainCommitMessage, plainPullRequest } from "../agentd/plainTexts.ts";
import { LibraosModelsHere } from "../gateway/libraosModelsHere.ts";
import * as ServerSettings from "../serverSettings.ts";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";

import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as ThreadTitleLinks from "./ThreadTitleLinks.ts";
import * as TextGenerators from "./TextGenerators.ts";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";

export type {
  BranchNameGenerationInput,
  BranchNameGenerationResult,
  CommitMessageGenerationInput,
  CommitMessageGenerationResult,
  PrContentGenerationInput,
  PrContentGenerationResult,
  ReviewGuideGenerationInput,
  ReviewGuideGenerationResult,
  ThreadTitleGenerationInput,
  ThreadTitleGenerationResult,
  TranscriptionPostProcessingInput,
  TranscriptionPostProcessingResult,
} from "@t3tools/provider-core/server/textGeneration";

export class TextGeneration extends Context.Service<TextGeneration, ProviderTextGeneration>()(
  "t3/textGeneration/TextGeneration",
) {}

type TextGenerationOp =
  | "generateCommitMessage"
  | "generatePrContent"
  | "generateBranchName"
  | "generateThreadTitle"
  | "generateReviewGuide"
  | "generateTranscriptionPostProcessing";

const LIBRAOS_MODELS_OFF =
  "Your team's owner turned off LibraOS models on this computer, and no other agent here can write this text.";

const resolveInstance = (
  registry: ProviderInstanceRegistry.ProviderInstanceRegistry["Service"],
  operation: TextGenerationOp,
  instanceId: ProviderInstanceId,
): Effect.Effect<ProviderInstance["textGeneration"], TextGenerationError> =>
  registry.getInstance(instanceId).pipe(
    Effect.flatMap((instance) =>
      instance
        ? Effect.succeed(instance.textGeneration)
        : Effect.fail(
            new TextGenerationError({
              operation,
              detail: `No provider instance registered for id '${instanceId}'.`,
            }),
          ),
    ),
  );

/** @public */
export const make = Effect.gen(function* () {
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const sourceControl = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const installationGate = yield* ProviderInstallationGate.ProviderInstallationGate;
  const textGenerators = yield* TextGenerators.TextGenerators;
  const libraosModelsHere = yield* LibraosModelsHere;
  const generateOnce = Effect.fn("TextGeneration.generate")(function* <A>(
    operation: TextGenerationOp,
    selection: ModelSelection,
    projectId: ProjectId | null | undefined,
    invoke: (
      service: ProviderTextGeneration,
      modelSelection: ModelSelection,
    ) => Effect.Effect<A, TextGenerationError>,
  ) {
    const textGenerator = yield* textGenerators.runner(selection.instanceId);
    const rejectedId = selection.instanceId;
    if (textGenerator !== undefined && operation !== "generateReviewGuide") {
      return yield* invoke(
        TextGenerationOperations.fromRunner("TextGenerator", textGenerator),
        selection,
      );
    }
    const instances = yield* registry.listInstances;
    const snapshots = yield* Effect.forEach(instances, (instance) => instance.snapshot.getSnapshot);
    const investigates = (instanceId: string) =>
      instances.some(
        (instance) => instance.instanceId === instanceId && instance.investigatesCheckout === true,
      );
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const selected = snapshots.find((provider) => provider.instanceId === selection.instanceId);
    const selectedDisabled = selected?.enabled === false;
    // A review guide reaches a text generator or non-investigating agent only through a fallback.
    const cannotInvestigate =
      operation === "generateReviewGuide" &&
      (textGenerator !== undefined ||
        (selected !== undefined && !investigates(selected.instanceId)));
    const readSettings = serverSettings.getSettings.pipe(
      Effect.mapError(
        (cause) =>
          new TextGenerationError({
            operation,
            detail: "Could not read fallback model settings.",
            cause,
          }),
      ),
    );
    // Until its gateway lists a model, a workspace's own choice names one that isn't there.
    const unlisted =
      isWorkspaceGatewayInstanceId(selection.instanceId) &&
      !isListedByWorkspaceGateway((yield* readSettings).providerInstances, selection);
    const libraosOff = !(yield* Ref.get(libraosModelsHere));
    const turnedOff = (instanceId: string) => libraosOff && isLibraosGatewayInstanceId(instanceId);
    // Only a failed probe counts: a pending one is also not installed yet.
    const unusable =
      cannotInvestigate ||
      unlisted ||
      turnedOff(selection.instanceId) ||
      selectedDisabled ||
      (selected?.enabled === true &&
        (!isProviderTextGenerationCapable(selected) ||
          selected.models.find((model) => model.slug === selection.model)
            ?.supportsTextGeneration === false ||
          (selected.status === "error" &&
            (!selected.installed || selected.auth.status === "unauthenticated"))));
    let gatewayOnly = false;
    let nobodyElse = false;
    if (unusable || exhaustedUsageWindow(selected, now, selection.model)) {
      const settings = yield* readSettings;
      const rejected = selection;
      const fallbackWhere = (sameInstance: boolean) =>
        fallbackTextGenerationModelSelection(
          settings.providerInstances,
          (instanceId, _driver, model) => {
            const provider = snapshots.find((candidate) => candidate.instanceId === instanceId);
            return (
              (sameInstance ? model !== rejected.model : instanceId !== rejected.instanceId) &&
              !turnedOff(instanceId) &&
              provider?.enabled === true &&
              resolveProjectProviderInstanceEnabled(settings, projectId ?? null, instanceId) &&
              provider.installed &&
              provider.auth.status !== "unauthenticated" &&
              provider.status !== "error" &&
              isProviderAvailable(provider) &&
              isProviderTextGenerationCapable(provider) &&
              provider.models.find((candidate) => candidate.slug === model)
                ?.supportsTextGeneration !== false &&
              // A gateway refuses a model it doesn't list, such as its agent's usual small one.
              (!listsGatewayCatalog(instanceId) ||
                provider.models.some((candidate) => candidate.slug === model)) &&
              (operation !== "generateReviewGuide" || investigates(instanceId)) &&
              !exhaustedUsageWindow(provider, now, model)
            );
          },
          settings,
        );
      // Another instance first; the rejected instance's other models only when none qualifies.
      const fallback = fallbackWhere(false) ?? fallbackWhere(true);
      gatewayOnly = fallback === null && isOnWorkspaceGateway(settings);
      nobodyElse = fallback === null;
      selection = fallback ?? selection;
    }
    if (cannotInvestigate && selection.instanceId === rejectedId) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "Review guides need a coding agent that can read the checkout. None is ready. Pick Codex or Claude as the review guide model in Settings → Source control & issues.",
      });
    }
    if (libraosOff && unusable && nobodyElse) {
      return yield* new TextGenerationError({ operation, detail: LIBRAOS_MODELS_OFF });
    }
    // Signed out, an agent can still post the text to its maker before it is refused (core#2263).
    const signedOut = unusable && selected?.auth.status === "unauthenticated";
    // A workspace whose gateway has no agent ready keeps the raw title.
    if (
      ((selectedDisabled || signedOut) && selection.instanceId === selected.instanceId) ||
      (unusable && gatewayOnly)
    ) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "No text generation provider is available. Enable or sign in to a provider that can generate text in Settings → Providers.",
      });
    }
    return yield* installationGate.execute(
      selection.instanceId,
      resolveInstance(registry, operation, selection.instanceId).pipe(
        Effect.flatMap((service) => invoke(service, selection)),
      ),
    );
  });
  // LibraOS can refuse a text before the plan was read again: it is then written as with the switch
  // known, once.
  const generate: typeof generateOnce = (operation, selection, projectId, invoke) => {
    const once = generateOnce(operation, selection, projectId, invoke);
    return once.pipe(
      Effect.catchIf(
        (error) => isLibraosModelsOffRefusal(error.detail),
        (error) =>
          Ref.getAndSet(libraosModelsHere, false).pipe(
            Effect.flatMap((unknown) => (unknown ? once : Effect.fail(error))),
          ),
      ),
    );
  };
  /** The person asked for a commit or a pull request, which LibraOS models being off can't stop. */
  const orPlain = <A>(
    { modelSelection }: { readonly modelSelection: ModelSelection },
    plain: () => A,
  ) =>
    Effect.catch((error: TextGenerationError) =>
      Ref.get(libraosModelsHere).pipe(
        Effect.flatMap((here) =>
          !here &&
          (error.detail === LIBRAOS_MODELS_OFF ||
            isLibraosGatewayInstanceId(modelSelection.instanceId))
            ? Effect.succeed(plain())
            : Effect.fail(error),
        ),
      ),
    );
  return TextGeneration.of({
    generateCommitMessage: Effect.fn("TextGeneration.generateCommitMessage")(function (input) {
      return generate(
        "generateCommitMessage",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generateCommitMessage({ ...input, modelSelection }),
      ).pipe(orPlain(input, () => plainCommitMessage(input)));
    }),
    generatePrContent: Effect.fn("TextGeneration.generatePrContent")(function (input) {
      return generate(
        "generatePrContent",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generatePrContent({ ...input, modelSelection }),
      ).pipe(orPlain(input, () => plainPullRequest(input)));
    }),
    generateBranchName: Effect.fn("TextGeneration.generateBranchName")(function* (input) {
      // The provider starts its own limit only once the installation gate lets the call in, so the
      // wait for a provider update needs one too.
      const admitted = yield* Deferred.make<void>();
      const admissionTimeout = Deferred.await(admitted).pipe(
        TextGenerationOperations.timeoutResponse({
          operation: "generateBranchName",
          responseTimeout: input.responseTimeout,
        }),
        Effect.andThen(Effect.never),
      );
      return yield* generate(
        "generateBranchName",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) =>
          Deferred.succeed(admitted, undefined).pipe(
            Effect.andThen(service.generateBranchName({ ...input, modelSelection })),
          ),
      ).pipe(Effect.raceFirst(admissionTimeout));
    }),
    generateReviewGuide: Effect.fn("TextGeneration.generateReviewGuide")(function (input) {
      return generate(
        "generateReviewGuide",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generateReviewGuide({ ...input, modelSelection }),
      );
    }),
    generateTranscriptionPostProcessing: Effect.fn(
      "TextGeneration.generateTranscriptionPostProcessing",
    )(function (input) {
      return generate(
        "generateTranscriptionPostProcessing",
        input.modelSelection,
        null,
        (service, modelSelection) =>
          service.generateTranscriptionPostProcessing({ ...input, modelSelection }),
      );
    }),
    generateThreadTitle: Effect.fn("TextGeneration.generateThreadTitle")(function (input) {
      return generate(
        "generateThreadTitle",
        input.modelSelection,
        input.projectId,
        (textGeneration, modelSelection) =>
          Effect.gen(function* () {
            const linkedContext =
              input.linkedContext ??
              (yield* ThreadTitleLinks.resolveThreadTitleLinks(input).pipe(
                Effect.provideService(
                  SourceControlProviderRegistry.SourceControlProviderRegistry,
                  sourceControl,
                ),
              ));
            return yield* textGeneration.generateThreadTitle({
              ...input,
              linkedContext,
              modelSelection,
            });
          }),
      );
    }),
  });
});

export const layer = Layer.effect(TextGeneration, make).pipe(
  Layer.provideMerge(TextGenerators.layer),
);
