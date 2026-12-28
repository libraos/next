import {
  OrchestrationV2CommandOutputFrame,
  OrchestrationV2SearchThreadError,
  OrchestrationV2SearchThreadInput,
  OrchestrationV2SearchThreadResult,
  OrchestrationV2SearchThreadsInput,
  OrchestrationV2SearchThreadsResult,
} from "./orchestrationV2.ts";
import { OrchestrationDispatchCommandError } from "./orchestrationDispatch.ts";
import {
  AgentMcpServers,
  AgentToolsList,
  AgentToolsListError,
  AgentToolsListInput,
} from "./agentTools.ts";
import {
  McpAppCallToolInput,
  McpAppCallToolResult,
  McpAppReadResourceInput,
  McpAppReadResourceResult,
  McpAppRequestError,
  McpAppToolInfo,
  McpAppToolInfoInput,
  McpAppUpdateModelContextInput,
} from "./mcpApps.ts";
import {
  PeerLink,
  PeerLinkClientPairingInput,
  PeerLinkLinkPairingInput,
  PeerLinkClientPairingResult,
  PeerLinkCreateInput,
  PeerLinkError,
  PeerLinkName,
  PeerLinkRemoveInput,
  PeerLinkRemoveResult,
  PeerLinkRequestAnswerInput,
  PeerLinkRequestError,
  ThreadHandoffError,
  PeerLinkSummary,
  PeerLinkThreadHistoryInput,
  PeerLinkSubscribeThreadInput,
  PeerLinkThreadItemInput,
  PeerLinkThreadReadError,
} from "./peerLink.ts";
import {
  ChatGptReconnectProfileInput,
  ChatGptReconnectProfile,
  ChatGptImportProfileInput,
  ChatGptHandoffInput,
  ChatGptHandoffState,
} from "./providerSetup.ts";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import {
  EnvironmentId,
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
} from "./baseSchemas.ts";
import { SecretSourceCheckResult } from "./settingsSecretValue.ts";
import { SecretReference } from "./secretReference.ts";
import {
  ProviderAuthCancelInput,
  ProviderAuthCompleteInput,
  ProviderAuthState,
  ProviderAuthStartInput,
  ProviderAuthRemoveMethodInput,
  ProviderAuthRespondInput,
  ProviderInstallCancelInput,
  ProviderInstallState,
  ProviderSetupError,
  ProviderSetupInput,
} from "./providerSetup.ts";

import {
  AcpRegistryAcceptUrlAuthInput,
  AcpRegistryAcceptUrlAuthResult,
  AcpRegistryDeleteSessionInput,
  AcpRegistryDeleteSessionResult,
  AcpRegistryDisableProviderInput,
  AcpRegistryDisableProviderResult,
  AcpRegistryImportSessionInput,
  AcpRegistryImportSessionResult,
  AcpRegistryListSessionsInput,
  AcpRegistryListSessionsResult,
  AcpRegistryListProvidersInput,
  AcpRegistryListProvidersResult,
  AcpRegistryLogoutInput,
  AcpRegistryLogoutResult,
  AcpRegistryManagedBinaryUninstallInput,
  AcpRegistryManagedBinaryUninstallResult,
  AcpRegistryOperationError,
  AcpRegistryPrepareInput,
  AcpRegistryPrepareResult,
  AcpRegistrySearchInput,
  AcpRegistrySearchResult,
  AcpRegistrySetProviderInput,
  AcpRegistrySetProviderResult,
} from "./acpRegistry.ts";
import { ExternalLauncherError, LaunchEditorInput } from "./editor.ts";
import {
  AuthAccessStreamError,
  AuthAccessStreamEvent,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import { ClientActivityReportInput } from "./background.ts";
import {
  FilesystemGetMetadataInput,
  FilesystemGetMetadataResult,
  FilesystemBrowseInput,
  FilesystemCreateFolderError,
  FilesystemCreateFolderInput,
  FilesystemCreateFolderResult,
  FilesystemListDrivesResult,
  FilesystemBrowseResult,
  FilesystemBrowseError,
} from "./filesystem.ts";
import {
  WorkspaceFoldersError,
  TaskFolder,
  TaskFolderError,
  WorkspaceAddTaskFolderRepositoryInput,
  WorkspaceApproveLayoutCommandsInput,
  WorkspaceLayoutCommandsInput,
  WorkspaceLayoutCommandsResult,
  WorkspaceListFoldersInput,
  WorkspaceListFoldersResult,
  WorkspaceScanFoldersInput,
  WorkspaceScanFoldersResult,
  WorkspaceTaskFolderInput,
  WorkspaceTaskFolderResult,
} from "./workspaceFolders.ts";
import {
  AgentSessionImportInput,
  AgentSessionImportProjectChangedError,
  AgentSessionImportProjectNotFoundError,
  AgentSessionImportResult,
  AgentSessionScanInput,
  AgentSessionScanResult,
  AgentSessionScanError,
} from "./agentSessions.ts";
import {
  AssetAccessError,
  AssetCreateUrlInput,
  AssetCreateUrlResult,
  AttachmentCreateUploadUrlInput,
  AttachmentCreateUploadUrlResult,
  AttachmentDeleteInput,
  AttachmentUploadSigningKeyError,
} from "./assets.ts";
import {
  PersistChatAttachmentsError,
  PersistChatAttachmentsInput,
  PersistChatAttachmentsResult,
} from "./chatAttachment.ts";
import {
  OrchestrationGetFullThreadDiffError,
  OrchestrationGetTurnDiffError,
} from "./checkpointDiff.ts";
import {
  WorktreeSetupCancelInput,
  WorktreeSetupCancelResult,
  WorktreeSetupStreamEvent,
  WorktreeSetupSubscribeInput,
} from "./worktreeSetup.ts";
import {
  GitActionProgressEvent,
  VcsSwitchRefInput,
  VcsSwitchRefResult,
  GitCommandError,
  VcsCreateRefInput,
  VcsCreateRefResult,
  VcsCreateWorktreeInput,
  VcsCreateWorktreeResult,
  VcsInitInput,
  VcsListRefsInput,
  VcsListRefsResult,
  GitManagerServiceError,
  GitPreparePullRequestThreadInput,
  GitPreparePullRequestThreadResult,
  VcsPullInput,
  GitPullRequestRefInput,
  VcsPullResult,
  VcsRemoveWorktreeInput,
  GitResolvePullRequestResult,
  GitRunStackedActionInput,
  VcsStatusInput,
  VcsBranchStatus,
  VcsStatusSubscriptionInput,
  VcsRefreshStatusResponse,
  VcsStatusStreamEvent,
} from "./git.ts";
import {
  ReviewBranchCommitsInput,
  ReviewBranchCommitsResult,
  ReviewDiffFileContentsInput,
  ReviewDiffFileContentsResult,
  ReviewDiffPreviewError,
  ReviewDiffPreviewInput,
  ReviewDiffPreviewResult,
} from "./review.ts";
import { KeybindingsConfigError } from "./keybindings.ts";
import { OrchestrationSearchThreadsError } from "./threadSearch.ts";
import {
  ProviderMcpSignInCompleteInput,
  ProviderMcpSignInCompleteResult,
  ProviderMcpSignInError,
  ProviderMcpSignInStartInput,
  ProviderMcpSignInStartResult,
  McpGatewayServerInput,
  McpGatewaySignOutInput,
  McpGatewayServers,
  McpGatewayServersInput,
  McpServerIcons,
  McpGatewaySignInCompleteInput,
  McpGatewaySignInStartResult,
  McpSignInProgress,
  McpSignInWatchInput,
  ProviderUploadFeedbackError,
  ProviderUploadFeedbackInput,
  ProviderUploadFeedbackResult,
} from "./provider.ts";
import { ProviderInstanceId, ProviderInstanceMutation } from "./providerInstance.ts";
import {
  IssueCandidates,
  IssueCandidatesInput,
  IssueCommentInput,
  IssueCommentsPage,
  IssueCommentsPageInput,
  IssueCreateInput,
  IssueCreateResult,
  IssueDetail,
  IssueLinkedThreadsResult,
  IssueDetailInput,
  IssueListInput,
  IssueListResult,
  IssueOperationError,
  IssueReactionInput,
  IssueScopeRef,
  IssueSetStateInput,
  IssueSummariesInput,
  IssueSummary,
  IssueTemplateList,
  IssueTrackerBindProjectInput,
  IssueTrackerConnectInput,
  IssueTrackerConnection,
  IssueTrackerConnectionError,
  IssueTrackerConnectionList,
  IssueUnavailableError,
  IssueUpdateInput,
  ThreadIssueKey,
} from "./issue.ts";
import {
  GuestShareCreateError,
  GuestShareCreateInput,
  GuestShareCreateResult,
} from "./guestShare.ts";
import { PullRequestReviewGuideResult } from "./pullRequestReviewGuide.ts";
import {
  PullRequestActionInput,
  PullRequestActivity,
  PullRequestArtifacts,
  PullRequestArtifactsInput,
  PullRequestChangeBreakdown,
  PullRequestCommentInput,
  PullRequestCommentUpdateInput,
  PullRequestDetail,
  PullRequestPreview,
  PullRequestChecks,
  PullRequestDiffFileContentsInput,
  PullRequestDiffFileContentsResult,
  PullRequestFilesViewedResult,
  PullRequestInvalidateInput,
  PullRequestRefreshSignal,
  PullRequestReportStateInput,
  PullRequestSubscribeRefreshesInput,
  PullRequestListInput,
  PullRequestListResult,
  PullRequestListStatsInput,
  PullRequestListStatsResult,
  PullRequestFilterOptions,
  PullRequestFilterOptionsInput,
  PullRequestOperationError,
  PullRequestReactionInput,
  PullRequestRef,
  PullRequestRoutingResult,
  PullRequestRoutingIdentityInput,
  PullRequestRoutingIdentityResult,
  PullRequestStack,
  PullRequestLinkedThreadsResult,
  PullRequestSummary,
  PullRequestReviewerCandidateList,
  PullRequestReviewerCandidatesInput,
  PullRequestReviewerRequestInput,
  PullRequestLabelCandidateList,
  PullRequestLabelChangeInput,
  PullRequestSetFilesViewedInput,
  PullRequestSubmitReviewInput,
  PullRequestThreadCommentsInput,
  PullRequestThreadCommentsResult,
  PullRequestThreadReplyInput,
  PullRequestThreadResolutionInput,
  PullRequestUnavailableError,
  PullRequestUpdateInput,
} from "./pullRequest.ts";
import {
  RelayClientInstallFailedError,
  RelayClientInstallProgressEventSchema,
  RelayClientStatusSchema,
} from "./relayClient.ts";
import {
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationGetWorkflowScriptError,
  OrchestrationV2GetNativeChildWorkError,
  OrchestrationV2StopWorkflowError,
  OrchestrationV2ForceStopThreadError,
  OrchestrationV2DispatchCommandError,
  OrchestrationV2GetShellSnapshotError,
  OrchestrationV2CommandOutputError,
  OrchestrationV2GetThreadProjectionError,
  OrchestrationV2RpcSchemas,
  OrchestrationV2ThreadHistoryPage,
  OrchestrationV2QuietMove,
  OrchestrationV2ThreadHandoff,
  OrchestrationV2ThreadLaunchError,
} from "./orchestrationV2.ts";
import {
  ProjectCreateNewInput,
  ProjectCreateNewResult,
  ProjectCreateFromThreadInput,
  ProjectCreateFromThreadResult,
  ProjectEnsureScratchResult,
  ProjectListEntriesError,
  ProjectListEntriesInput,
  ProjectListEntriesResult,
  ProjectListIgnoredFilesInput,
  ProjectListIgnoredFilesResult,
  ProjectReadFileError,
  ProjectReadFileInput,
  ProjectReadFileResult,
  ProjectSearchContentsError,
  ProjectSearchContentsInput,
  ProjectSearchContentsResult,
  ProjectSearchEntriesError,
  ProjectSearchEntriesInput,
  ProjectSearchEntriesResult,
  ProjectWriteFileError,
  ProjectWriteFileInput,
  ProjectWriteFileResult,
} from "./project.ts";
import {
  TerminalAttachInput,
  TerminalObserveInput,
  TerminalAttachStreamEvent,
  TerminalClearInput,
  TerminalCloseInput,
  TerminalError,
  TerminalMetadataStreamEvent,
  TerminalOpenInput,
  TerminalResizeInput,
  TerminalSessionSnapshot,
  TerminalWriteInput,
} from "./terminal.ts";
import {
  DiscoveredLocalServerList,
  ConfiguredLocalServerUrls,
  HtmlPreviewTheme,
  PreviewCloseInput,
  PreviewError,
  PreviewEvent,
  PreviewListInput,
  PreviewListResult,
  PreviewClearProfileError,
  PreviewClearProfileInput,
  PreviewReportProfilesInput,
  PreviewStopLocalServerError,
  PreviewStopLocalServerInput,
  PreviewOpenInput,
  PreviewReportStatusInput,
  PreviewResizeInput,
  PreviewAdjustInput,
  PreviewSessionSnapshot,
} from "./preview.ts";
import {
  DeviceActionInput,
  DeviceCloseInput,
  DeviceConfigureInput,
  DeviceDetail,
  DeviceDetailInput,
  DeviceError,
  DeviceListInput,
  SshDeviceHostConfig,
  DeviceEasAccount,
  DeviceEasAccountError,
  DeviceEasAccountInput,
  DeviceSimlockIdentity,
  DeviceSimlockIdentityError,
  DeviceSimlockIdentityInput,
  DeviceHostSummary,
  DeviceOpenInput,
  DeviceServiceState,
  DeviceSession,
  DeviceShutdownInput,
} from "./device.ts";
import {
  ServerConfigStreamEvent,
  DesktopUpdateCommitInput,
  OtlpEndpointCheckInput,
  ServerPrepareTriageError,
  ServerPrepareTriageInput,
  ServerPrepareTriageResult,
  OtlpEndpointCheckResult,
  ServerConfig,
  ServerProviderUpdateError,
  ServerProviderUpdateInput,
  ServerLifecycleStreamEvent,
  ServerRemoveKeybindingInput,
  ServerRemoveKeybindingResult,
  ServerProviderUpdatedPayload,
  ProviderRuntimeModeLimitsInput,
  ProviderRuntimeModeLimitsResult,
  ServerSelfUpdateError,
  ServerNpmRelease,
  ServerNpmReleaseError,
  ServerNpmReleaseInput,
  ServerSelfUpdateInput,
  ServerSelfUpdateProgressEvent,
  ServerSelfUpdateResult,
  ServerTraceDiagnosticsResult,
  ServerProcessDiagnosticsResult,
  ServerProcessResourceHistoryInput,
  ServerProcessResourceHistoryResult,
  ServerSignalProcessInput,
  ServerSignalProcessResult,
  ServerSetTelemetryTierInput,
  ServerReportClientErrorInput,
  ServerTelemetryStatus,
  TelemetryLockedError,
  ServerUpsertKeybindingInput,
  ServerUpsertKeybindingResult,
} from "./server.ts";
import {
  HostResourcesSnapshot,
  ResourceTelemetryHistory,
  ResourceTelemetryHistoryInput,
  ResourceTelemetryRetryResult,
  ResourceTelemetrySnapshot,
} from "./resourceTelemetry.ts";
import {
  AgentdAnswerApprovalInput,
  AgentdApproval,
  AgentdBackupCreated,
  AgentdBackupCreateInput,
  AgentdCommandOutput,
  AgentdConnectAgentInput,
  AgentdError,
  AgentdInboxItem,
  AgentdJoinTeamInput,
  AgentdTeamNodeInput,
  AgentdTeamNodeStatus,
  AgentdPeople,
  AgentdPeopleInput,
  AgentdStartTaskInput,
  AgentdStartTaskResult,
  AgentdFolderTrust,
  AgentdFolderTrustInput,
  AgentdRetryStartInput,
  AgentdStatus,
  AgentdStopTaskInput,
  AgentdTask,
  AgentdTaskInput,
  AgentdTaskProgress,
  AgentdLinkThreadTaskInput,
  AgentdPullTaskBranchInput,
  AgentdPullTaskBranchResult,
  AgentdCloudModelSourceInput,
  AgentdTaskRow,
  AgentdAcceptEulaInput,
  AgentdEula,
  AgentdWorkerGateway,
  AgentdWorkerGatewayInput,
  AgentdWorkerProviders,
  AgentdWorkerProviderInput,
  AgentdSetMaxWorkersInput,
  AgentdSetupState,
  AgentdSetupStartInput,
  AgentdPermissionModeState,
  AgentdCloudSetup,
  AgentdCloudSetupInput,
  AgentdCloudGitHubCheck,
  AgentdCloudGitHubCheckInput,
  AgentdCloudGitHubConnect,
  AgentdCloudGitHubConnectInput,
  AgentdCloudGitHubConnectResult,
  AgentdCloudRepos,
  AgentdCloudReposInput,
  AgentdWorkspaceActionInput,
  AgentdWorkspaceActionResult,
  AgentdWorkspaceSession,
  AgentdWorkspacePorts,
  AgentdWorkspacePortsInput,
  AgentdWorkspaceMachine,
  AgentdWorkspaceMachineInput,
  AgentdWorkspaceSessionInput,
  AgentdWorkspaceCredentialInput,
  AgentdWorkspaceCredential,
  AgentdWorkspaces,
  AgentdWorkspaceTask,
  AgentdWorkspaceTaskInput,
  AgentdWorkspaceTasks,
  AgentdWorkspaceDefaults,
  AgentdWorkspaceGatewayKey,
  AgentdWorkspaceGatewayKeyInput,
  AgentdWorkspaceAgentAccess,
  AgentdWorkspaceAgentAccessDisclosure,
  AgentdWorkspaceAgentAccessDisclosureInput,
  AgentdWorkspaceAgentAccessInput,
  AgentdCloudEstimate,
  AgentdCloudEstimateInput,
  AgentdCloudConfigureInput,
  AgentdCloudConfigured,
  AgentdCloudPlanSetupInput,
  AgentdCloudPlanSetupResult,
  AgentdCloudKeyFileCheck,
  AgentdServicesRepairResult,
  AgentdServicesRepairInput,
  AgentdCloudKeyFileInput,
  AgentdCloudReview,
  AgentdCloudReviewInput,
  AgentdTaskDefaults,
  AgentdTaskDefaultsInput,
  AgentdCheckProgram,
  AgentdCheckProgramInput,
  AgentdFolderGit,
  AgentdFolderGitInput,
  AgentdGitIdentity,
  AgentdGitIdentityInput,
  AgentdSetGitIdentityInput,
  AgentdSelfcheck,
  AgentdSelfcheckSendInput,
  AgentdSelfcheckSent,
  AgentdCloudTaskInput,
  AgentdTaskOther,
  AgentdTaskOthersInput,
} from "./agentd.ts";
import {
  AgentdSkillError,
  AgentdSkillInput,
  AgentdSkillInstallInput,
  AgentdSkills,
} from "./agentdSkills.ts";
import {
  AgentdBeforeSendConfirmInput,
  AgentdBeforeSendDiscardInput,
  AgentdBeforeSendError,
  AgentdBeforeSendReview,
  AgentdBeforeSendReviewInput,
  AgentdPlaceholderMap,
  AgentdPlaceholdersInput,
  AgentdPluginEnableInput,
  AgentdPluginError,
  AgentdPluginInput,
  AgentdPluginSettingsInput,
  AgentdPluginRemoveInput,
  AgentdPluginDeveloperModeInput,
  AgentdPluginLocalInput,
  AgentdPluginSourceInput,
  AgentdPluginSourceRemoveInput,
  AgentdPlugins,
  AgentdPluginsListInput,
} from "./agentdPlugins.ts";
import {
  AgentdConnectorAddInput,
  AgentdConnectorConnectCompleteInput,
  AgentdConnectorConnectInput,
  AgentdConnectorConnectStarted,
  AgentdConnectorProbe,
  AgentdConnectorProbeInput,
  AgentdConnectorRef,
  AgentdConnectors,
  AgentdConnectorSetEnabledInput,
  AgentdConnectorsListInput,
  AgentdCustomizeError,
  AgentdSkillDetail,
  AgentdSkillRef,
  AgentdSkillSetEnabledInput,
} from "./agentdCustomize.ts";
import {
  AgentdHostedKnowledgeConnected,
  AgentdHostedKnowledgeConnectInput,
  AgentdHostedKnowledgeDisconnected,
  AgentdHostedKnowledgeDisconnectInput,
  AgentdHostedKnowledgeError,
  AgentdHostedKnowledgePreview,
  AgentdHostedKnowledgePreviewInput,
  AgentdHostedKnowledgeStatus,
} from "./agentdHostedKnowledge.ts";
import {
  AgentdFolderSyncAnswerDeletionInput,
  AgentdFolderSyncBroughtUpToDate,
  AgentdFolderSyncCheck,
  AgentdFolderSyncCheckInput,
  AgentdFolderSyncDeletionAnswered,
  AgentdFolderSyncError,
  AgentdFolderSyncEvent,
  AgentdFolderSyncFolderInput,
  AgentdFolderSyncStarted,
  AgentdFolderSyncStartInput,
  AgentdFolderSyncUndoInput,
  AgentdFolderSyncUndone,
} from "./agentdFolderSync.ts";
import {
  AgentdScheduleActionInput,
  AgentdScheduleActionResult,
  AgentdSchedules,
} from "./agentdSchedules.ts";
import {
  LibraosGatewayCheckout,
  LibraosGatewayCheckoutInput,
  LibraosCloudRouteInput,
  LibraosGatewayConnectInput,
  LibraosGatewayCredits,
  LibraosGatewayError,
  LibraosGatewayPlanCheckoutInput,
  LibraosGatewayPlans,
  LibraosGatewaySignIn,
  LibraosGatewaySignInStartInput,
  LibraosGatewayStatus,
  LibraosPlanOverageInput,
  LibraosPlanOverageResult,
  LibraosPlanResetUseInput,
  LibraosPlanResetUseResult,
  LibraosPlanResets,
  LibraosTeamUsage,
} from "./libraosGateway.ts";
import {
  LibraosNewTeam,
  LibraosNewTeamInput,
  LibraosTeam,
  LibraosTeamAccounts,
  LibraosTeamBillingOnlyInput,
  LibraosTeamBillingOnlyResult,
  LibraosTeamIdInput,
  LibraosTeamInviteByLinkInput,
  LibraosTeamInviteByLinkResult,
  LibraosTeamInviteInput,
  LibraosTeamInviteResult,
  LibraosTeamMemberLimitInput,
  LibraosTeamMemberLimitResult,
  LibraosTeamsSummary,
  LibraosTeamSwitchInput,
  LibraosTeamSwitchResult,
} from "./libraosTeams.ts";
import {
  RelayHostApproveInput,
  RelayHostError,
  RelayHostRevokeInput,
  RelayHostRevokeResult,
  RelayHostSetOffInput,
  RelayHostSetRequireApprovalInput,
  RelayHostStatus,
} from "./relayHost.ts";
import {
  CustomGatewaySaveInput,
  CustomGatewayAddResult,
  CustomGatewayError,
  CustomGatewayIdInput,
  CustomGatewayList,
  CustomGatewayHiddenModelsInput,
  CustomGatewayRenameInput,
} from "./customGateway.ts";
import {
  UsageLimitSourceError,
  ProviderConsumeResetCreditInput,
  ProviderConsumeResetCreditResult,
} from "./providerUsageLimits.ts";
import { UsagePricing, UsageReadError, UsageSummary, UsageSummaryInput } from "./usage.ts";
import { WrappedHistory, WrappedReadError } from "./wrapped.ts";
import {
  StorageCleanupReport,
  DatabaseReclaimError,
  DatabaseStorageStatus,
  ServerSettings,
  ServerSettingsError,
  ServerSettingsUpdateResult,
  ClientServerSettingsPatch,
  ListTextGeneratorModelsInput,
  ListTextGeneratorModelsResult,
  TextGeneratorError,
} from "./settings.ts";
import {
  WorkflowAnswerInput,
  WorkflowRequestError,
  WorkflowDefinitionChangeResult,
  WorkflowDefinitionDeleteInput,
  WorkflowDefinitionFiles,
  WorkflowDefinitionGetInput,
  WorkflowDefinitionSaveInput,
  WorkflowRunCancelInput,
  WorkflowRunDetail,
  WorkflowRunGetInput,
  WorkflowRunResumeInput,
  WorkflowRunsAbout,
  WorkflowRunsAboutInput,
  WorkflowCounts,
  WorkflowRunsUpdate,
  WorkflowRunsSubscribeInput,
} from "./workflow.ts";
import {
  ScheduledTaskDeleteInput,
  ScheduledTaskDeleteResult,
  ScheduledTaskError,
  ScheduledTaskListInput,
  ScheduledTaskListResult,
  ScheduledTaskRunNowInput,
  ScheduledTaskRotateWebhookTokenInput,
  ScheduledTaskListWebhookDeliveriesInput,
  ScheduledTaskListWebhookDeliveriesResult,
  ScheduledTaskGetWebhookDeliveryInput,
  ScheduledTaskGetWebhookDeliveryResult,
  ScheduledTaskRunNowResult,
  ScheduledTaskSetEnabledInput,
  ScheduledTaskUpsertInput,
  ScheduledTaskMutationResult,
} from "./scheduledTask.ts";
import {
  HomeWidgetApplyEditsInput,
  HomeWidgetApplyEditsResult,
  HomeWidgetDeleteInput,
  HomeWidgetDeleteResult,
  HomeWidgetError,
  HomeWidgetListInput,
  HomeWidgetListResult,
} from "./homeWidget.ts";
import {
  SecretRequestAnswerInput,
  SecretRequestError,
  SecretStorePastedInput,
  SecretStorePastedResult,
} from "./secretRequest.ts";
import { AgentFeedbackAnswerInput, AgentFeedbackRequestError } from "./agentFeedback.ts";
import {
  ProjectCloneActionInput,
  ProjectCloneActionResult,
  ProjectCloneListEvent,
  ProjectCloneStartInput,
  ProjectCloneStartResult,
  ProjectCloneSubscribeInput,
} from "./projectClone.ts";
import {
  SourceControlCloneRepositoryInput,
  SourceControlCloneRepositoryResult,
  SourceControlDiscoveryResult,
  SourceControlPublishHostInput,
  SourceControlPublishHostResult,
  SourceControlPublishRepositoryInput,
  SourceControlPublishRepositoryResult,
  SourceControlRepositoryError,
  SourceControlRepositoryInfo,
  SourceControlRepositoryLookupInput,
  SourceControlAppAccess,
  SourceControlAppAccessInput,
  SourceControlStarredInput,
  SourceControlSignInError,
  SourceControlSignInInput,
  SourceControlSignInPrompt,
  SourceControlSignInResult,
} from "./sourceControl.ts";
import { VcsError } from "./vcs.ts";
import { Project, ProjectMutation, ProjectMutationError } from "./project.ts";

export const WS_METHODS = {
  projectsListEntries: "projects.listEntries",
  projectsListIgnoredFiles: "projects.listIgnoredFiles",
  projectsReadFile: "projects.readFile",
  projectsSearchContents: "projects.searchContents",
  projectsSearchEntries: "projects.searchEntries",
  projectsWriteFile: "projects.writeFile",
  projectsMutate: "projects.mutate",
  projectsEnsureScratch: "projects.ensureScratch",
  projectsCreateNew: "projects.createNew",
  projectsCreateFromThread: "projects.createFromThread",
  threadsMoveWorkspace: "threads.moveWorkspace",

  shellOpenInEditor: "shell.openInEditor",

  filesystemBrowse: "filesystem.browse",
  filesystemListDrives: "filesystem.listDrives",
  filesystemCreateFolder: "filesystem.createFolder",
  workspaceListFolders: "workspace.listFolders",
  workspaceScanFolders: "workspace.scanFolders",
  workspaceTaskFolder: "workspace.taskFolder",
  workspaceAddTaskFolderRepository: "workspace.addTaskFolderRepository",
  workspaceLayoutCommands: "workspace.layoutCommands",
  workspaceApproveLayoutCommands: "workspace.approveLayoutCommands",
  filesystemGetMetadata: "filesystem.getMetadata",
  agentSessionsScan: "agentSessions.scan",
  agentSessionsImport: "agentSessions.import",
  assetsCreateUrl: "assets.createUrl",
  assetsPersistChatAttachments: "assets.persistChatAttachments",
  attachmentsCreateUploadUrl: "attachments.createUploadUrl",
  attachmentsDelete: "attachments.delete",

  mcpAppsCallTool: "mcpApps.callTool",
  mcpAppsToolInfo: "mcpApps.toolInfo",
  mcpAppsReadResource: "mcpApps.readResource",
  mcpAppsUpdateModelContext: "mcpApps.updateModelContext",

  providerUploadFeedback: "provider.uploadFeedback",
  providerMcpSignInStart: "provider.mcpSignIn.start",
  mcpGatewayServers: "mcpGateway.servers",
  mcpServerIcons: "mcpGateway.serverIcons",
  mcpGatewaySignInStart: "mcpGateway.signIn.start",
  mcpGatewaySignInComplete: "mcpGateway.signIn.complete",
  mcpGatewaySignOut: "mcpGateway.signOut",
  mcpSignInWatch: "mcpGateway.signIn.watch",
  providerMcpSignInComplete: "provider.mcpSignIn.complete",
  providerAuthStart: "provider.auth.start",
  providerConsumeResetCredit: "provider.consumeResetCredit",
  providerAuthComplete: "provider.auth.complete",
  chatGptReconnectProfile: "provider.chatgpt.reconnect-profile",
  chatGptImportProfile: "provider.chatgpt.import-profile",
  chatGptHandoffSubscribe: "provider.chatgpt.handoff.subscribe",
  providerAuthRespond: "provider.auth.respond",
  providerAuthCancel: "provider.auth.cancel",
  providerAuthRemoveMethod: "provider.auth.removeMethod",
  providerAuthLogout: "provider.auth.logout",
  providerAuthSubscribe: "provider.auth.subscribe",
  providerInstallStart: "provider.install.start",
  providerInstallCancel: "provider.install.cancel",
  providerInstallSubscribe: "provider.install.subscribe",
  providerInstallRemove: "provider.install.remove",

  vcsPull: "vcs.pull",
  vcsRefreshStatus: "vcs.refreshStatus",
  vcsListRefs: "vcs.listRefs",
  vcsCreateWorktree: "vcs.createWorktree",
  vcsRemoveWorktree: "vcs.removeWorktree",
  vcsCreateRef: "vcs.createRef",
  vcsSwitchRef: "vcs.switchRef",
  vcsInit: "vcs.init",

  gitRunStackedAction: "git.runStackedAction",
  gitResolvePullRequest: "git.resolvePullRequest",
  gitPreparePullRequestThread: "git.preparePullRequestThread",

  reviewGetBranchCommits: "review.getBranchCommits",
  reviewGetDiffPreview: "review.getDiffPreview",
  reviewGetDiffFileContents: "review.getDiffFileContents",

  terminalOpen: "terminal.open",
  terminalAttach: "terminal.attach",
  terminalObserve: "terminal.observe",
  terminalWrite: "terminal.write",
  terminalResize: "terminal.resize",
  terminalClear: "terminal.clear",
  terminalClose: "terminal.close",

  previewOpen: "preview.open",
  previewResize: "preview.resize",
  previewAdjust: "preview.adjust",
  previewClose: "preview.close",
  previewList: "preview.list",
  previewClearProfile: "preview.clearProfile",
  previewReportProfiles: "preview.reportProfiles",
  previewReportStatus: "preview.reportStatus",
  previewStopLocalServer: "preview.stopLocalServer",

  deviceConfigure: "device.configure",
  deviceList: "device.list",
  deviceTestHost: "device.testHost",
  deviceEasAccount: "device.easAccount",
  deviceSimlockIdentity: "device.simlockIdentity",
  deviceOpen: "device.open",
  deviceClose: "device.close",
  deviceShutdown: "device.shutdown",
  deviceDetail: "device.detail",
  deviceAction: "device.action",

  serverProbe: "server.probe",
  serverGetConfig: "server.getConfig",
  serverGetNpmRelease: "server.getNpmRelease",
  serverRefreshProviders: "server.refreshProviders",
  toolsList: "tools.list",
  toolsAgentMcpServers: "tools.agentMcpServers",
  serverGetProviderRuntimeModeLimits: "server.getProviderRuntimeModeLimits",
  serverUpdateProvider: "server.updateProvider",
  serverUpdateServer: "server.updateServer",
  serverUpdateServerWithProgress: "server.updateServerWithProgress",
  serverCommitDesktopUpdate: "server.commitDesktopUpdate",
  serverUpsertKeybinding: "server.upsertKeybinding",
  serverRemoveKeybinding: "server.removeKeybinding",
  serverRunStorageCleanup: "server.runStorageCleanup",
  serverGetStorageCleanupReport: "server.getStorageCleanupReport",
  serverGetDatabaseStorage: "server.getDatabaseStorage",
  serverReclaimDatabaseSpace: "server.reclaimDatabaseSpace",
  peerLinksList: "peerLinks.list",
  peerLinksNames: "peerLinks.names",
  threadHandoffOptions: "threadHandoff.options",
  threadHandoffStays: "threadHandoff.stays",
  threadHandoffStart: "threadHandoff.start",
  threadHandoffCancel: "threadHandoff.cancel",
  threadHandoffAdopt: "threadHandoff.adopt",
  peerLinksLink: "peerLinks.link",
  peerLinksUnlink: "peerLinks.unlink",
  peerLinksAnswerRequest: "peerLinks.answerRequest",
  peerLinksSubscribeThread: "peerLinks.subscribeThread",
  peerLinksThreadHistoryPage: "peerLinks.threadHistoryPage",
  peerLinksThreadItem: "peerLinks.threadItem",
  peerLinksPairClient: "peerLinks.pairClient",
  peerLinksPairLink: "peerLinks.pairLink",
  serverGetSettings: "server.getSettings",
  serverUpdateSettings: "server.updateSettings",
  serverDiscoverSourceControl: "server.discoverSourceControl",
  serverCheckSecretSource: "server.checkSecretSource",
  serverSearchAcpRegistry: "server.searchAcpRegistry",
  serverPrepareAcpRegistryAgent: "server.prepareAcpRegistryAgent",
  serverUninstallAcpRegistryManagedBinary: "server.uninstallAcpRegistryManagedBinary",
  serverAcceptAcpRegistryUrlAuth: "server.acceptAcpRegistryUrlAuth",
  serverListAcpRegistrySessions: "server.listAcpRegistrySessions",
  serverImportAcpRegistrySession: "server.importAcpRegistrySession",
  serverDeleteAcpRegistrySession: "server.deleteAcpRegistrySession",
  serverListAcpRegistryProviders: "server.listAcpRegistryProviders",
  serverSetAcpRegistryProvider: "server.setAcpRegistryProvider",
  serverDisableAcpRegistryProvider: "server.disableAcpRegistryProvider",
  serverLogoutAcpRegistry: "server.logoutAcpRegistry",
  serverGetTraceDiagnostics: "server.getTraceDiagnostics",
  serverGetProcessDiagnostics: "server.getProcessDiagnostics",
  serverGetHostResources: "server.getHostResources",
  serverGetProcessResourceHistory: "server.getProcessResourceHistory",
  serverGetResourceTelemetryHistory: "server.getResourceTelemetryHistory",
  serverRetryResourceTelemetry: "server.retryResourceTelemetry",
  serverCheckOtlpEndpoint: "server.checkOtlpEndpoint",
  serverSetTelemetryTier: "server.setTelemetryTier",
  serverReportClientError: "server.reportClientError",
  serverListTextGeneratorModels: "server.listTextGeneratorModels",
  serverPrepareTriage: "server.prepareTriage",
  serverSignalProcess: "server.signalProcess",
  serverReportClientActivity: "server.reportClientActivity",
  serverGetUsageSummary: "server.getUsageSummary",
  serverRefreshUsageRates: "server.refreshUsageRates",
  serverGetWrappedHistory: "server.getWrappedHistory",

  workflowsSubscribe: "workflows.subscribe",
  workflowsCounts: "workflows.counts",
  workflowsGet: "workflows.get",
  workflowsAbout: "workflows.about",
  workflowsAnswer: "workflows.answer",
  workflowsResume: "workflows.resume",
  workflowsCancel: "workflows.cancel",
  workflowsGetDefinition: "workflows.getDefinition",
  workflowsSaveDefinition: "workflows.saveDefinition",
  workflowsDeleteDefinition: "workflows.deleteDefinition",

  scheduledTasksSubscribe: "scheduledTasks.subscribe",
  homeWidgetsSubscribe: "homeWidgets.subscribe",
  homeWidgetsDelete: "homeWidgets.delete",
  homeWidgetsApplyEdits: "homeWidgets.applyEdits",
  scheduledTasksUpsert: "scheduledTasks.upsert",
  scheduledTasksSetEnabled: "scheduledTasks.setEnabled",
  scheduledTasksDelete: "scheduledTasks.delete",
  scheduledTasksRunNow: "scheduledTasks.runNow",
  scheduledTasksRotateWebhookToken: "scheduledTasks.rotateWebhookToken",
  secretsAnswerRequest: "secrets.answerRequest",
  secretsStorePasted: "secrets.storePasted",
  agentFeedbackAnswerRequest: "agentFeedback.answerRequest",
  guestShareCreate: "guestShare.create",
  scheduledTasksListWebhookDeliveries: "scheduledTasks.listWebhookDeliveries",
  scheduledTasksGetWebhookDelivery: "scheduledTasks.getWebhookDelivery",

  cloudGetRelayClientStatus: "cloud.getRelayClientStatus",
  cloudInstallRelayClient: "cloud.installRelayClient",

  pullRequestsList: "pullRequests.list",
  pullRequestsListStats: "pullRequests.listStats",
  pullRequestsFilterOptions: "pullRequests.filterOptions",
  pullRequestsSummary: "pullRequests.summary",
  pullRequestsRouting: "pullRequests.routing",
  pullRequestsRoutingIdentity: "pullRequests.routingIdentity",
  pullRequestsStack: "pullRequests.stack",
  pullRequestsLinkedThreads: "pullRequests.linkedThreads",
  pullRequestsDetail: "pullRequests.detail",
  pullRequestsPreview: "pullRequests.preview",
  pullRequestsChecks: "pullRequests.checks",
  pullRequestsActivity: "pullRequests.activity",
  pullRequestsArtifacts: "pullRequests.artifacts",
  pullRequestsReviewGuide: "pullRequests.reviewGuide",
  pullRequestsGenerateReviewGuide: "pullRequests.generateReviewGuide",
  pullRequestsThreadComments: "pullRequests.threadComments",
  pullRequestsDiffFileContents: "pullRequests.diffFileContents",
  pullRequestsFilesViewed: "pullRequests.filesViewed",
  pullRequestsChangeBreakdown: "pullRequests.changeBreakdown",
  pullRequestsSetFilesViewed: "pullRequests.setFilesViewed",
  pullRequestsRunAction: "pullRequests.runAction",
  pullRequestsUpdate: "pullRequests.update",
  pullRequestsComment: "pullRequests.comment",
  pullRequestsUpdateComment: "pullRequests.updateComment",
  pullRequestsSubmitReview: "pullRequests.submitReview",
  pullRequestsReplyToThread: "pullRequests.replyToThread",
  pullRequestsSetThreadResolution: "pullRequests.setThreadResolution",
  pullRequestsSetReaction: "pullRequests.setReaction",
  pullRequestsInvalidate: "pullRequests.invalidate",
  pullRequestsReportState: "pullRequests.reportState",
  pullRequestsSubscribeRefreshes: "pullRequests.subscribeRefreshes",
  pullRequestsSubscribeLinkedThreadRefreshes: "pullRequests.subscribeLinkedThreadRefreshes",
  pullRequestsReviewerCandidates: "pullRequests.reviewerCandidates",
  pullRequestsRequestReviewers: "pullRequests.requestReviewers",
  pullRequestsLabelCandidates: "pullRequests.labelCandidates",
  pullRequestsSetLabels: "pullRequests.setLabels",

  // Issue tracking methods
  issuesList: "issues.list",
  issuesDetail: "issues.detail",
  issuesSummaries: "issues.summaries",
  issuesComments: "issues.comments",
  issuesTemplates: "issues.templates",
  issuesCandidates: "issues.candidates",
  issuesCreate: "issues.create",
  issuesComment: "issues.comment",
  issuesUpdate: "issues.update",
  issuesSetState: "issues.setState",
  issuesReact: "issues.react",
  issuesLinkedThreads: "issues.linkedThreads",
  issueTrackersList: "issueTrackers.list",
  issueTrackersConnect: "issueTrackers.connect",
  issueTrackersBindProject: "issueTrackers.bindProject",

  sourceControlLookupRepository: "sourceControl.lookupRepository",
  sourceControlCloneRepository: "sourceControl.cloneRepository",
  sourceControlPublishRepository: "sourceControl.publishRepository",
  sourceControlPublishHost: "sourceControl.publishHost",
  sourceControlSignInStart: "sourceControl.signInStart",
  sourceControlSignInWait: "sourceControl.signInWait",
  sourceControlSignInCancel: "sourceControl.signInCancel",
  sourceControlAppAccess: "sourceControl.appAccess",
  sourceControlStarred: "sourceControl.starred",
  sourceControlStar: "sourceControl.star",
  projectCloneStart: "projectClone.start",
  projectCloneCancel: "projectClone.cancel",
  projectCloneRetry: "projectClone.retry",
  subscribeProjectClones: "subscribeProjectClones",

  subscribeVcsStatus: "subscribeVcsStatus",
  subscribeVcsBranch: "subscribeVcsBranch",
  vcsRefreshBranch: "vcs.refreshBranch",
  subscribeWorktreeSetup: "subscribeWorktreeSetup",
  worktreeSetupCancel: "worktreeSetup.cancel",
  subscribeTerminalMetadata: "subscribeTerminalMetadata",
  subscribePreviewEvents: "subscribePreviewEvents",
  subscribeHtmlPreviewTheme: "subscribeHtmlPreviewTheme",
  subscribeDiscoveredLocalServers: "subscribeDiscoveredLocalServers",
  subscribeDeviceState: "subscribeDeviceState",
  subscribeServerConfig: "subscribeServerConfig",
  subscribeServerLifecycle: "subscribeServerLifecycle",
  subscribeAuthAccess: "subscribeAuthAccess",
  subscribeResourceTelemetry: "subscribeResourceTelemetry",

  agentdStatus: "agentd.status",
  agentdSubscribeTasks: "agentd.subscribeTasks",
  agentdTask: "agentd.task",
  agentdSubscribeTaskOutput: "agentd.subscribeTaskOutput",
  agentdSubscribeTaskProgress: "agentd.subscribeTaskProgress",
  agentdStopTask: "agentd.stopTask",
  agentdRecheckTask: "agentd.recheckTask",
  agentdContinueTask: "agentd.continueTask",
  agentdLinkThreadTask: "agentd.linkThreadTask",
  agentdPullTaskBranch: "agentd.pullTaskBranch",
  agentdSetCloudModelSource: "agentd.setCloudModelSource",
  agentdStartTask: "agentd.startTask",
  agentdRetryStart: "agentd.retryStart",
  agentdFolderTrust: "agentd.folderTrust",
  agentdApprovals: "agentd.approvals",
  agentdAnswerApproval: "agentd.answerApproval",
  agentdInbox: "agentd.inbox",
  agentdPeople: "agentd.people",
  agentdConnectAgent: "agentd.connectAgent",
  agentdJoinTeam: "agentd.joinTeam",
  agentdBackupCreate: "agentd.backupCreate",
  agentdCloudSetup: "agentd.cloudSetup",
  agentdCloudGitHubCheck: "agentd.cloudGitHubCheck",
  agentdCloudGitHubConnect: "agentd.cloudGitHubConnect",
  agentdCloudGitHubWait: "agentd.cloudGitHubWait",
  agentdCloudRepos: "agentd.cloudRepos",
  agentdCloudEstimate: "agentd.cloudEstimate",
  agentdWorkspaces: "agentd.workspaces",
  agentdWorkspaceTasks: "agentd.workspaceTasks",
  agentdWorkspaceTask: "agentd.workspaceTask",
  agentdWorkspaceDefaults: "agentd.workspaceDefaults",
  agentdWorkspaceGatewayKey: "agentd.workspaceGatewayKey",
  agentdWorkspaceAction: "agentd.workspaceAction",
  agentdWorkspaceAgentAccess: "agentd.workspaceAgentAccess",
  agentdWorkspaceAgentAccessDisclosure: "agentd.workspaceAgentAccessDisclosure",
  agentdWorkspaceSession: "agentd.workspaceSession",
  agentdWorkspacePorts: "agentd.workspacePorts",
  agentdWorkspaceMachine: "agentd.workspaceMachine",
  agentdWorkspaceCredential: "agentd.workspaceCredential",
  agentdSchedules: "agentd.schedules",
  agentdScheduleAction: "agentd.scheduleAction",
  agentdCloudReview: "agentd.cloudReview",
  agentdCloudConfigure: "agentd.cloudConfigure",
  agentdCloudPlanSetup: "agentd.cloudPlanSetup",
  agentdCloudKeyFile: "agentd.cloudKeyFile",
  agentdCloudKeyFileFix: "agentd.cloudKeyFileFix",
  agentdRepairServices: "agentd.repairServices",
  agentdTaskDefaults: "agentd.taskDefaults",
  agentdFolderGit: "agentd.folderGit",
  agentdGitIdentity: "agentd.gitIdentity",
  agentdCheckProgram: "agentd.checkProgram",
  agentdSetGitIdentity: "agentd.setGitIdentity",
  agentdSelfcheck: "agentd.selfcheck",
  agentdSelfcheckSend: "agentd.selfcheckSend",
  agentdTaskOthers: "agentd.taskOthers",
  agentdSubscribeTeamNode: "agentd.subscribeTeamNode",
  agentdSetTeamNode: "agentd.setTeamNode",
  agentdTeamNodeForeground: "agentd.teamNodeForeground",
  agentdEula: "agentd.eula",
  agentdAcceptEula: "agentd.acceptEula",
  agentdWorkerGateway: "agentd.workerGateway",
  agentdSetWorkerGateway: "agentd.setWorkerGateway",
  agentdWorkerProviders: "agentd.workerProviders",
  agentdWorkerProviderAction: "agentd.workerProviderAction",
  agentdSetupStart: "agentd.setupStart",
  agentdSubscribeSetup: "agentd.subscribeSetup",
  agentdPermissionMode: "agentd.permissionMode",
  agentdLowerPermissionMode: "agentd.lowerPermissionMode",
  agentdSetMaxWorkers: "agentd.setMaxWorkers",
  agentdSkillsList: "agentd.skillsList",
  agentdSkillsInstall: "agentd.skillsInstall",
  agentdSkillsRemove: "agentd.skillsRemove",
  agentdPluginsList: "agentd.pluginsList",
  agentdPluginsRefresh: "agentd.pluginsRefresh",
  agentdPluginsInstall: "agentd.pluginsInstall",
  agentdPluginsRemove: "agentd.pluginsRemove",
  agentdPluginsSetEnabled: "agentd.pluginsSetEnabled",
  agentdPluginsSetup: "agentd.pluginsSetup",
  agentdPluginsSetSettings: "agentd.pluginsSetSettings",
  agentdCustomizeConnectorsList: "agentd.customizeConnectorsList",
  agentdCustomizeConnectorSetEnabled: "agentd.customizeConnectorSetEnabled",
  agentdCustomizeConnectorAdd: "agentd.customizeConnectorAdd",
  agentdCustomizeConnectorRemove: "agentd.customizeConnectorRemove",
  agentdCustomizeConnectorProbe: "agentd.customizeConnectorProbe",
  agentdCustomizeConnectorConnectStart: "agentd.customizeConnectorConnectStart",
  agentdCustomizeConnectorConnectComplete: "agentd.customizeConnectorConnectComplete",
  agentdCustomizeConnectorDisconnect: "agentd.customizeConnectorDisconnect",
  agentdCustomizeSkillRead: "agentd.customizeSkillRead",
  agentdCustomizeSkillSetEnabled: "agentd.customizeSkillSetEnabled",
  agentdPluginsAddSource: "agentd.pluginsAddSource",
  agentdPluginsRemoveSource: "agentd.pluginsRemoveSource",
  agentdPluginsSetDeveloperMode: "agentd.pluginsSetDeveloperMode",
  agentdPluginsAddLocal: "agentd.pluginsAddLocal",
  agentdBeforeSendReview: "agentd.beforeSendReview",
  agentdBeforeSendConfirm: "agentd.beforeSendConfirm",
  agentdBeforeSendDiscard: "agentd.beforeSendDiscard",
  agentdPlaceholders: "agentd.placeholders",
  agentdHostedKnowledgeStatus: "agentd.hostedKnowledgeStatus",
  agentdHostedKnowledgePreview: "agentd.hostedKnowledgePreview",
  agentdHostedKnowledgeConnect: "agentd.hostedKnowledgeConnect",
  agentdHostedKnowledgeDisconnect: "agentd.hostedKnowledgeDisconnect",
  agentdFolderSyncCheck: "agentd.folderSyncCheck",
  agentdFolderSyncStart: "agentd.folderSyncStart",
  agentdFolderSyncBringUpToDate: "agentd.folderSyncBringUpToDate",
  agentdSubscribeFolderSync: "agentd.subscribeFolderSync",
  agentdFolderSyncUndo: "agentd.folderSyncUndo",
  agentdFolderSyncAnswerDeletion: "agentd.folderSyncAnswerDeletion",
  agentdFolderSyncForget: "agentd.folderSyncForget",

  libraosGatewayStatus: "libraosGateway.status",
  libraosGatewayConnect: "libraosGateway.connect",
  libraosGatewayDisconnect: "libraosGateway.disconnect",
  customGatewayList: "customGateway.list",
  customGatewayAdd: "customGateway.add",
  customGatewayRename: "customGateway.rename",
  customGatewaySetHiddenModels: "customGateway.setHiddenModels",
  customGatewayRemove: "customGateway.remove",
  customGatewayRefreshModels: "customGateway.refreshModels",
  libraosGatewaySignInStart: "libraosGateway.signInStart",
  libraosGatewaySignInWait: "libraosGateway.signInWait",
  libraosGatewaySignInCancel: "libraosGateway.signInCancel",
  libraosGatewayCredits: "libraosGateway.credits",
  libraosGatewayCheckout: "libraosGateway.checkout",
  libraosGatewayPlans: "libraosGateway.plans",
  libraosGatewayPlanCheckout: "libraosGateway.planCheckout",
  libraosGatewaySetCloudRoute: "libraosGateway.setCloudRoute",
  libraosGatewaySetPlanOverage: "libraosGateway.setPlanOverage",
  libraosGatewayPlanResets: "libraosGateway.planResets",
  libraosGatewayTeamUsage: "libraosGateway.teamUsage",
  libraosGatewayUsePlanReset: "libraosGateway.usePlanReset",
  libraosGatewayTeamAccounts: "libraosGateway.teamAccounts",
  libraosGatewayTeamsSummary: "libraosGateway.teamsSummary",
  libraosGatewayTeam: "libraosGateway.team",
  libraosGatewayTeamInvite: "libraosGateway.teamInvite",
  libraosGatewayTeamRevokeInvite: "libraosGateway.teamRevokeInvite",
  libraosGatewayTeamRemoveMember: "libraosGateway.teamRemoveMember",
  libraosGatewayTeamSetMemberLimit: "libraosGateway.teamSetMemberLimit",
  libraosGatewayTeamSetBillingOnly: "libraosGateway.teamSetBillingOnly",
  libraosGatewayTeamSetInviteByLink: "libraosGateway.teamSetInviteByLink",
  libraosGatewaySwitchTeam: "libraosGateway.switchTeam",
  libraosGatewayNewTeam: "libraosGateway.newTeam",
  relayHostStatus: "relayHost.status",
  relayHostRevokeDevice: "relayHost.revokeDevice",
  relayHostDisconnect: "relayHost.disconnect",
  relayHostSetOff: "relayHost.setOff",
  relayHostSetRequireApproval: "relayHost.setRequireApproval",
  relayHostApprove: "relayHost.approve",
} as const;

const WsServerUpsertKeybindingRpc = Rpc.make(WS_METHODS.serverUpsertKeybinding, {
  payload: ServerUpsertKeybindingInput,
  success: ServerUpsertKeybindingResult,
  error: Schema.Union([KeybindingsConfigError, EnvironmentAuthorizationError]),
});

const WsServerRemoveKeybindingRpc = Rpc.make(WS_METHODS.serverRemoveKeybinding, {
  payload: ServerRemoveKeybindingInput,
  success: ServerRemoveKeybindingResult,
  error: Schema.Union([KeybindingsConfigError, EnvironmentAuthorizationError]),
});

const WsServerProbeRpc = Rpc.make(WS_METHODS.serverProbe, {
  payload: Schema.Struct({}),
  success: Schema.Struct({
    serverTime: Schema.optionalKey(IsoDateTime),
  }),
  error: EnvironmentAuthorizationError,
});

const WsServerGetConfigRpc = Rpc.make(WS_METHODS.serverGetConfig, {
  payload: Schema.Struct({}),
  success: ServerConfig,
  error: Schema.Union([KeybindingsConfigError, ServerSettingsError, EnvironmentAuthorizationError]),
});

export const WsServerRefreshProvidersRpc = Rpc.make(WS_METHODS.serverRefreshProviders, {
  payload: Schema.Struct({
    instanceId: Schema.optional(ProviderInstanceId),
    cwd: Schema.optional(TrimmedNonEmptyString),
    fresh: Schema.optional(Schema.Boolean),
    /** Bypass model caches; explicit rediscovery may open sessions, background refreshes must not. */
    refreshModels: Schema.optional(Schema.Boolean),
    /**
     * A model picker opened: refetch a model manifest older than a few minutes and probe providers
     * only when it changed. The other fields are ignored and the config stream carries the result.
     */
    modelCatalogOnly: Schema.optional(Schema.Boolean),
    /**
     * Usage limits view refreshed: refresh usage limit sources and provider usage limits in
     * parallel without full provider health checks, PATH/maintenance lookups, or model discovery.
     * The config stream carries the result. Set `fresh` only for a user's refresh, so providers
     * that read limits at most once per interval, such as Antigravity, read again now.
     */
    limitsOnly: Schema.optional(Schema.Boolean),
    /** Read secret references again; unlocking a vault can prompt on the host, so only explicit user refreshes ask. */
    reloadSecrets: Schema.optional(Schema.Boolean),
    /**
     * Reply without snapshots, or with only the requested instance's cwd snapshot. Snapshots then
     * reach the client only through these replies, so another client's scan shows on its next
     * refresh, at most one TTL later.
     */
    workspaceSnapshotsOnDemand: Schema.optional(Schema.Boolean),
    /** As on `subscribeServerConfig`: add /usage-limits to the replied snapshot. */
    usageLimitsCommand: Schema.optional(Schema.Boolean),
    /** As on `subscribeServerConfig`: a failed cwd scan replies with the machine catalog as a pending snapshot. */
    providerCatalogsOnDemand: Schema.optional(Schema.Boolean),
    /**
     * Reply with no providers; the config stream carries the result. For callers that only wait
     * for the refresh. Ignored with `instanceId` and `cwd`, whose reply is the snapshot.
     */
    omitProviders: Schema.optional(Schema.Boolean),
    /**
     * With `providerCatalogsOnDemand`, a cwd reply also carries the machine slash command names
     * and skills with their `catalogDigest`. Sent by a client whose held lists are not current.
     */
    machineCatalog: Schema.optional(Schema.Boolean),
  }),
  success: ServerProviderUpdatedPayload,
  error: Schema.Union([EnvironmentAuthorizationError, ProviderSetupError]),
});

const WsServerGetProviderRuntimeModeLimitsRpc = Rpc.make(
  WS_METHODS.serverGetProviderRuntimeModeLimits,
  {
    payload: ProviderRuntimeModeLimitsInput,
    success: ProviderRuntimeModeLimitsResult,
    error: EnvironmentAuthorizationError,
  },
);

const WsServerUpdateProviderRpc = Rpc.make(WS_METHODS.serverUpdateProvider, {
  payload: ServerProviderUpdateInput,
  success: ServerProviderUpdatedPayload,
  error: Schema.Union([ServerProviderUpdateError, EnvironmentAuthorizationError]),
});

const ProviderSetupRpcError = Schema.Union([ProviderSetupError, EnvironmentAuthorizationError]);

const WsProviderConsumeResetCreditRpc = Rpc.make(WS_METHODS.providerConsumeResetCredit, {
  payload: ProviderConsumeResetCreditInput,
  success: ProviderConsumeResetCreditResult,
  error: Schema.Union([ProviderSetupError, UsageLimitSourceError, EnvironmentAuthorizationError]),
});

const WsProviderAuthStartRpc = Rpc.make(WS_METHODS.providerAuthStart, {
  payload: ProviderAuthStartInput,
  success: ProviderAuthState,
  error: ProviderSetupRpcError,
});

const WsProviderAuthRespondRpc = Rpc.make(WS_METHODS.providerAuthRespond, {
  payload: ProviderAuthRespondInput,
  success: ProviderAuthState,
  error: ProviderSetupRpcError,
});

const WsProviderAuthCompleteRpc = Rpc.make(WS_METHODS.providerAuthComplete, {
  payload: ProviderAuthCompleteInput,
  success: ProviderAuthState,
  error: ProviderSetupRpcError,
});

const WsChatGptReconnectProfileRpc = Rpc.make(WS_METHODS.chatGptReconnectProfile, {
  payload: ChatGptReconnectProfileInput,
  success: Schema.NullOr(ChatGptReconnectProfile),
  error: ProviderSetupRpcError,
});
const WsChatGptImportProfileRpc = Rpc.make(WS_METHODS.chatGptImportProfile, {
  payload: ChatGptImportProfileInput,
  success: ProviderAuthState,
  error: ProviderSetupRpcError,
});
const WsChatGptHandoffSubscribeRpc = Rpc.make(WS_METHODS.chatGptHandoffSubscribe, {
  payload: ChatGptHandoffInput,
  success: ChatGptHandoffState,
  error: ProviderSetupRpcError,
  stream: true,
});

const WsProviderAuthCancelRpc = Rpc.make(WS_METHODS.providerAuthCancel, {
  payload: ProviderAuthCancelInput,
  success: ProviderAuthState,
  error: ProviderSetupRpcError,
});

const WsProviderAuthRemoveMethodRpc = Rpc.make(WS_METHODS.providerAuthRemoveMethod, {
  payload: ProviderAuthRemoveMethodInput,
  success: ProviderAuthState,
  error: ProviderSetupRpcError,
});

const WsProviderAuthLogoutRpc = Rpc.make(WS_METHODS.providerAuthLogout, {
  payload: ProviderSetupInput,
  success: ProviderAuthState,
  error: ProviderSetupRpcError,
});

const WsProviderAuthSubscribeRpc = Rpc.make(WS_METHODS.providerAuthSubscribe, {
  payload: ProviderSetupInput,
  success: ProviderAuthState,
  error: ProviderSetupRpcError,
  stream: true,
});

const WsProviderInstallStartRpc = Rpc.make(WS_METHODS.providerInstallStart, {
  payload: ProviderSetupInput,
  success: ProviderInstallState,
  error: ProviderSetupRpcError,
});

const WsProviderInstallCancelRpc = Rpc.make(WS_METHODS.providerInstallCancel, {
  payload: ProviderInstallCancelInput,
  success: ProviderInstallState,
  error: ProviderSetupRpcError,
});

const WsProviderInstallSubscribeRpc = Rpc.make(WS_METHODS.providerInstallSubscribe, {
  payload: ProviderSetupInput,
  success: ProviderInstallState,
  error: ProviderSetupRpcError,
  stream: true,
});

const WsProviderInstallRemoveRpc = Rpc.make(WS_METHODS.providerInstallRemove, {
  payload: ProviderSetupInput,
  success: ProviderInstallState,
  error: ProviderSetupRpcError,
});

const WsServerGetNpmReleaseRpc = Rpc.make(WS_METHODS.serverGetNpmRelease, {
  payload: ServerNpmReleaseInput,
  success: Schema.NullOr(ServerNpmRelease),
  error: Schema.Union([ServerNpmReleaseError, EnvironmentAuthorizationError]),
});

const WsServerUpdateServerRpc = Rpc.make(WS_METHODS.serverUpdateServer, {
  payload: ServerSelfUpdateInput,
  success: ServerSelfUpdateResult,
  error: Schema.Union([ServerSelfUpdateError, EnvironmentAuthorizationError]),
});

const WsServerUpdateServerWithProgressRpc = Rpc.make(WS_METHODS.serverUpdateServerWithProgress, {
  payload: ServerSelfUpdateInput,
  success: ServerSelfUpdateProgressEvent,
  error: Schema.Union([ServerSelfUpdateError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsServerCommitDesktopUpdateRpc = Rpc.make(WS_METHODS.serverCommitDesktopUpdate, {
  payload: DesktopUpdateCommitInput,
  success: ServerSelfUpdateResult,
  error: Schema.Union([ServerSelfUpdateError, EnvironmentAuthorizationError]),
});

const WsToolsListRpc = Rpc.make(WS_METHODS.toolsList, {
  payload: AgentToolsListInput,
  success: AgentToolsList,
  error: Schema.Union([AgentToolsListError, ServerSettingsError, EnvironmentAuthorizationError]),
});

/** Servers the environment's agents load from their own configs, ready to add to T3's list. */
const WsToolsAgentMcpServersRpc = Rpc.make(WS_METHODS.toolsAgentMcpServers, {
  payload: Schema.Struct({}),
  success: AgentMcpServers,
  error: EnvironmentAuthorizationError,
});

const WsServerRunStorageCleanupRpc = Rpc.make(WS_METHODS.serverRunStorageCleanup, {
  payload: Schema.Struct({}),
  success: StorageCleanupReport,
  error: Schema.Union([ServerSettingsError, EnvironmentAuthorizationError]),
});
const WsServerGetStorageCleanupReportRpc = Rpc.make(WS_METHODS.serverGetStorageCleanupReport, {
  payload: Schema.Struct({}),
  success: Schema.NullOr(StorageCleanupReport),
  stream: true,
  error: EnvironmentAuthorizationError,
});

const WsServerGetDatabaseStorageRpc = Rpc.make(WS_METHODS.serverGetDatabaseStorage, {
  payload: Schema.Struct({}),
  success: Schema.NullOr(DatabaseStorageStatus),
  stream: true,
  error: EnvironmentAuthorizationError,
});

const ThreadHandoffProjectChoice = Schema.Struct({
  id: Project.fields.id,
  title: Project.fields.title,
  workspaceRoot: Project.fields.workspaceRoot,
});
export type ThreadHandoffProjectChoice = typeof ThreadHandoffProjectChoice.Type;

const ThreadHandoffOption = Schema.Struct({
  environmentId: EnvironmentId,
  label: Schema.String,
  projectId: Schema.NullOr(ProjectId),
  reason: Schema.NullOr(Schema.String),
  projectSelectionRequired: Schema.optionalKey(Schema.Boolean),
  projectChoices: Schema.optionalKey(Schema.Array(ThreadHandoffProjectChoice)),
});
export type ThreadHandoffOption = typeof ThreadHandoffOption.Type;

const WsThreadHandoffOptionsRpc = Rpc.make(WS_METHODS.threadHandoffOptions, {
  payload: Schema.Struct({ threadId: ThreadId }),
  success: Schema.Struct({
    options: Schema.Array(ThreadHandoffOption),
    scratch: Schema.optionalKey(Schema.Boolean),
  }),
  error: Schema.Union([ThreadHandoffError, EnvironmentAuthorizationError]),
});

const ThreadHandoffQueuedMessage = Schema.Struct({
  messageId: MessageId,
  text: Schema.String,
  /** It has files, images or quotes, which its text alone doesn't hold. */
  attached: Schema.Boolean,
});
export type ThreadHandoffQueuedMessage = typeof ThreadHandoffQueuedMessage.Type;

/** What a move of the thread now would leave on this environment, for the user to know before it. */
const WsThreadHandoffStaysRpc = Rpc.make(WS_METHODS.threadHandoffStays, {
  payload: Schema.Struct({ threadId: ThreadId }),
  success: Schema.Struct({
    /** The thread is longer than a move takes: only its newest messages go along. */
    olderMessages: Schema.Boolean,
    /** Some files of its messages can't go along; the messages name them instead. */
    attachments: Schema.Boolean,
    /** Its messages have files that go along, to a machine with `threadImportFiles`. */
    files: Schema.optionalKey(Schema.Boolean),
    /** Its messages not sent yet, in the order they would go out. */
    queued: Schema.optionalKey(Schema.Array(ThreadHandoffQueuedMessage)),
  }),
  error: Schema.Union([ThreadHandoffError, EnvironmentAuthorizationError]),
});

const WsThreadHandoffStartRpc = Rpc.make(WS_METHODS.threadHandoffStart, {
  payload: Schema.Struct({
    threadId: ThreadId,
    environmentId: EnvironmentId,
    projectId: Schema.optional(ProjectId),
    /** The agent's request this accepts, when the move answers one. */
    turnItemId: Schema.optional(TurnItemId),
    /** Starts no turn there, and waits for one running here to end instead of refusing. */
    quiet: Schema.optionalKey(OrchestrationV2QuietMove),
  }),
  success: OrchestrationV2ThreadHandoff,
  error: Schema.Union([ThreadHandoffError, EnvironmentAuthorizationError]),
});

const WsThreadHandoffCancelRpc = Rpc.make(WS_METHODS.threadHandoffCancel, {
  /**
   * With `turnItemId` it declines that request; without, it cancels a move waiting on its turn
   * or clears a failed one. `handoffId` limits it to that move, so a stale dismiss can't end a
   * newer one.
   */
  payload: Schema.Struct({
    threadId: ThreadId,
    turnItemId: Schema.optional(TurnItemId),
    handoffId: Schema.optional(TrimmedNonEmptyString),
  }),
  success: Schema.Struct({}),
  error: Schema.Union([ThreadHandoffError, EnvironmentAuthorizationError]),
});

/** Makes a thread that was moved here over a limited link an ordinary thread of this environment. */
const WsThreadHandoffAdoptRpc = Rpc.make(WS_METHODS.threadHandoffAdopt, {
  payload: Schema.Struct({ threadId: ThreadId }),
  success: Schema.Struct({}),
  error: Schema.Union([ThreadHandoffError, EnvironmentAuthorizationError]),
});

const WsServerReclaimDatabaseSpaceRpc = Rpc.make(WS_METHODS.serverReclaimDatabaseSpace, {
  payload: Schema.Struct({}),
  error: Schema.Union([DatabaseReclaimError, EnvironmentAuthorizationError]),
});

const WsPeerLinksListRpc = Rpc.make(WS_METHODS.peerLinksList, {
  payload: Schema.Struct({}),
  success: Schema.Struct({ links: Schema.Array(PeerLinkSummary) }),
  error: Schema.Union([PeerLinkError, EnvironmentAuthorizationError]),
});

/** The unexpired links' names, readable with thread read access. */
const WsPeerLinksNamesRpc = Rpc.make(WS_METHODS.peerLinksNames, {
  payload: Schema.Struct({}),
  success: Schema.Struct({ links: Schema.Array(PeerLinkName) }),
  error: Schema.Union([PeerLinkError, EnvironmentAuthorizationError]),
});

const WsPeerLinksLinkRpc = Rpc.make(WS_METHODS.peerLinksLink, {
  payload: PeerLinkCreateInput,
  success: PeerLink,
  error: Schema.Union([PeerLinkError, EnvironmentAuthorizationError]),
});

const WsPeerLinksUnlinkRpc = Rpc.make(WS_METHODS.peerLinksUnlink, {
  payload: PeerLinkRemoveInput,
  success: PeerLinkRemoveResult,
  error: Schema.Union([PeerLinkError, EnvironmentAuthorizationError]),
});

/** A linked environment's thread, as its own thread subscription streams it. */
const WsPeerLinksSubscribeThreadRpc = Rpc.make(WS_METHODS.peerLinksSubscribeThread, {
  payload: PeerLinkSubscribeThreadInput,
  success: OrchestrationV2RpcSchemas.subscribeThread.output,
  error: Schema.Union([PeerLinkThreadReadError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsPeerLinksThreadHistoryPageRpc = Rpc.make(WS_METHODS.peerLinksThreadHistoryPage, {
  payload: PeerLinkThreadHistoryInput,
  success: OrchestrationV2ThreadHistoryPage,
  error: Schema.Union([PeerLinkThreadReadError, EnvironmentAuthorizationError]),
});

const WsPeerLinksThreadItemRpc = Rpc.make(WS_METHODS.peerLinksThreadItem, {
  payload: PeerLinkThreadItemInput,
  success: OrchestrationV2RpcSchemas.getTurnItem.output,
  error: Schema.Union([PeerLinkThreadReadError, EnvironmentAuthorizationError]),
});

const WsPeerLinksPairClientRpc = Rpc.make(WS_METHODS.peerLinksPairClient, {
  payload: PeerLinkClientPairingInput,
  success: PeerLinkClientPairingResult,
  error: Schema.Union([PeerLinkError, EnvironmentAuthorizationError]),
});

const WsPeerLinksPairLinkRpc = Rpc.make(WS_METHODS.peerLinksPairLink, {
  payload: PeerLinkLinkPairingInput,
  success: PeerLinkClientPairingResult,
  error: Schema.Union([PeerLinkError, EnvironmentAuthorizationError]),
});

const WsPeerLinksAnswerRequestRpc = Rpc.make(WS_METHODS.peerLinksAnswerRequest, {
  payload: PeerLinkRequestAnswerInput,
  error: Schema.Union([PeerLinkRequestError, EnvironmentAuthorizationError]),
});

// No in-tree caller; installed Swift TestFlight builds still request it.
const WsServerGetSettingsRpc = Rpc.make(WS_METHODS.serverGetSettings, {
  payload: Schema.Struct({}),
  success: ServerSettings,
  error: Schema.Union([ServerSettingsError, EnvironmentAuthorizationError]),
});

const WsServerUpdateSettingsRpc = Rpc.make(WS_METHODS.serverUpdateSettings, {
  payload: Schema.Struct({
    patch: ClientServerSettingsPatch,
    providerInstanceMutation: Schema.optionalKey(ProviderInstanceMutation),
    /** Opt-in: encode the reply as default-stripped sparse settings when `settingsDefaultsDigest` matches. */
    sparseResult: Schema.optionalKey(Schema.Boolean),
    /** Compiled digest of client default `ServerSettings`; mismatches fall back to full settings. */
    settingsDefaultsDigest: Schema.optionalKey(TrimmedNonEmptyString),
  }),
  success: ServerSettingsUpdateResult,
  error: Schema.Union([ServerSettingsError, EnvironmentAuthorizationError]),
});

const WsServerDiscoverSourceControlRpc = Rpc.make(WS_METHODS.serverDiscoverSourceControl, {
  payload: Schema.Struct({}),
  success: SourceControlDiscoveryResult,
  error: EnvironmentAuthorizationError,
});

const WsServerCheckSecretSourceRpc = Rpc.make(WS_METHODS.serverCheckSecretSource, {
  payload: Schema.Struct({ source: SecretReference }),
  success: SecretSourceCheckResult,
  error: EnvironmentAuthorizationError,
});

const WsServerSearchAcpRegistryRpc = Rpc.make(WS_METHODS.serverSearchAcpRegistry, {
  payload: AcpRegistrySearchInput,
  success: AcpRegistrySearchResult,
  error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
});

const WsServerPrepareAcpRegistryAgentRpc = Rpc.make(WS_METHODS.serverPrepareAcpRegistryAgent, {
  payload: AcpRegistryPrepareInput,
  success: AcpRegistryPrepareResult,
  error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
});

const WsServerUninstallAcpRegistryManagedBinaryRpc = Rpc.make(
  WS_METHODS.serverUninstallAcpRegistryManagedBinary,
  {
    payload: AcpRegistryManagedBinaryUninstallInput,
    success: AcpRegistryManagedBinaryUninstallResult,
    error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
  },
);

const WsServerAcceptAcpRegistryUrlAuthRpc = Rpc.make(WS_METHODS.serverAcceptAcpRegistryUrlAuth, {
  payload: AcpRegistryAcceptUrlAuthInput,
  success: AcpRegistryAcceptUrlAuthResult,
  error: EnvironmentAuthorizationError,
});

const WsServerListAcpRegistrySessionsRpc = Rpc.make(WS_METHODS.serverListAcpRegistrySessions, {
  payload: AcpRegistryListSessionsInput,
  success: AcpRegistryListSessionsResult,
  error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
});

const WsServerImportAcpRegistrySessionRpc = Rpc.make(WS_METHODS.serverImportAcpRegistrySession, {
  payload: AcpRegistryImportSessionInput,
  success: AcpRegistryImportSessionResult,
  error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
});

const WsServerDeleteAcpRegistrySessionRpc = Rpc.make(WS_METHODS.serverDeleteAcpRegistrySession, {
  payload: AcpRegistryDeleteSessionInput,
  success: AcpRegistryDeleteSessionResult,
  error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
});

const WsServerListAcpRegistryProvidersRpc = Rpc.make(WS_METHODS.serverListAcpRegistryProviders, {
  payload: AcpRegistryListProvidersInput,
  success: AcpRegistryListProvidersResult,
  error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
});

const WsServerSetAcpRegistryProviderRpc = Rpc.make(WS_METHODS.serverSetAcpRegistryProvider, {
  payload: AcpRegistrySetProviderInput,
  success: AcpRegistrySetProviderResult,
  error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
});

const WsServerDisableAcpRegistryProviderRpc = Rpc.make(
  WS_METHODS.serverDisableAcpRegistryProvider,
  {
    payload: AcpRegistryDisableProviderInput,
    success: AcpRegistryDisableProviderResult,
    error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
  },
);

const WsServerLogoutAcpRegistryRpc = Rpc.make(WS_METHODS.serverLogoutAcpRegistry, {
  payload: AcpRegistryLogoutInput,
  success: AcpRegistryLogoutResult,
  error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
});

const WsServerGetTraceDiagnosticsRpc = Rpc.make(WS_METHODS.serverGetTraceDiagnostics, {
  payload: Schema.Struct({}),
  success: ServerTraceDiagnosticsResult,
  error: EnvironmentAuthorizationError,
});

const WsServerGetProcessDiagnosticsRpc = Rpc.make(WS_METHODS.serverGetProcessDiagnostics, {
  payload: Schema.Struct({}),
  success: ServerProcessDiagnosticsResult,
  error: EnvironmentAuthorizationError,
});

const WsServerGetHostResourcesRpc = Rpc.make(WS_METHODS.serverGetHostResources, {
  payload: Schema.Struct({}),
  success: HostResourcesSnapshot,
  error: EnvironmentAuthorizationError,
});

const WsServerGetProcessResourceHistoryRpc = Rpc.make(WS_METHODS.serverGetProcessResourceHistory, {
  payload: ServerProcessResourceHistoryInput,
  success: ServerProcessResourceHistoryResult,
  error: EnvironmentAuthorizationError,
});

const WsServerGetResourceTelemetryHistoryRpc = Rpc.make(
  WS_METHODS.serverGetResourceTelemetryHistory,
  {
    payload: ResourceTelemetryHistoryInput,
    success: ResourceTelemetryHistory,
    error: EnvironmentAuthorizationError,
  },
);

const WsServerRetryResourceTelemetryRpc = Rpc.make(WS_METHODS.serverRetryResourceTelemetry, {
  payload: Schema.Struct({}),
  success: ResourceTelemetryRetryResult,
  error: EnvironmentAuthorizationError,
});

const WsServerCheckOtlpEndpointRpc = Rpc.make(WS_METHODS.serverCheckOtlpEndpoint, {
  payload: OtlpEndpointCheckInput,
  success: OtlpEndpointCheckResult,
  error: EnvironmentAuthorizationError,
});

const WsServerSetTelemetryTierRpc = Rpc.make(WS_METHODS.serverSetTelemetryTier, {
  payload: ServerSetTelemetryTierInput,
  success: ServerTelemetryStatus,
  error: Schema.Union([TelemetryLockedError, ServerSettingsError, EnvironmentAuthorizationError]),
});

/** Answers whether the report was queued; false below Full or when throttled. */
const WsServerReportClientErrorRpc = Rpc.make(WS_METHODS.serverReportClientError, {
  payload: ServerReportClientErrorInput,
  success: Schema.Boolean,
  error: EnvironmentAuthorizationError,
});

const WsServerListTextGeneratorModelsRpc = Rpc.make(WS_METHODS.serverListTextGeneratorModels, {
  payload: ListTextGeneratorModelsInput,
  success: ListTextGeneratorModelsResult,
  error: Schema.Union([TextGeneratorError, EnvironmentAuthorizationError]),
});

const WsServerPrepareTriageRpc = Rpc.make(WS_METHODS.serverPrepareTriage, {
  payload: ServerPrepareTriageInput,
  success: ServerPrepareTriageResult,
  error: Schema.Union([ServerPrepareTriageError, EnvironmentAuthorizationError]),
});

const WsServerGetUsageSummaryRpc = Rpc.make(WS_METHODS.serverGetUsageSummary, {
  payload: UsageSummaryInput,
  success: UsageSummary,
  error: Schema.Union([EnvironmentAuthorizationError, UsageReadError]),
});

const WsServerRefreshUsageRatesRpc = Rpc.make(WS_METHODS.serverRefreshUsageRates, {
  payload: Schema.Struct({}),
  success: UsagePricing,
  error: EnvironmentAuthorizationError,
});

const WsServerGetWrappedHistoryRpc = Rpc.make(WS_METHODS.serverGetWrappedHistory, {
  payload: Schema.Struct({}),
  success: WrappedHistory,
  error: Schema.Union([EnvironmentAuthorizationError, WrappedReadError]),
});

const WsServerSignalProcessRpc = Rpc.make(WS_METHODS.serverSignalProcess, {
  payload: ServerSignalProcessInput,
  success: ServerSignalProcessResult,
  error: EnvironmentAuthorizationError,
});

const WsCloudGetRelayClientStatusRpc = Rpc.make(WS_METHODS.cloudGetRelayClientStatus, {
  payload: Schema.Struct({}),
  success: RelayClientStatusSchema,
  error: EnvironmentAuthorizationError,
});

const WsCloudInstallRelayClientRpc = Rpc.make(WS_METHODS.cloudInstallRelayClient, {
  payload: Schema.Struct({}),
  success: RelayClientInstallProgressEventSchema,
  error: Schema.Union([RelayClientInstallFailedError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsServerReportClientActivityRpc = Rpc.make(WS_METHODS.serverReportClientActivity, {
  payload: ClientActivityReportInput,
  error: EnvironmentAuthorizationError,
});

const PullRequestRpcError = Schema.Union([
  PullRequestUnavailableError,
  PullRequestOperationError,
  EnvironmentAuthorizationError,
]);

const WsPullRequestsListRpc = Rpc.make(WS_METHODS.pullRequestsList, {
  payload: PullRequestListInput,
  success: PullRequestListResult,
  error: PullRequestRpcError,
});

// GitHub line counts cost 40-60% of the listing read; fetch separately so rows arrive first.
const WsPullRequestsListStatsRpc = Rpc.make(WS_METHODS.pullRequestsListStats, {
  payload: PullRequestListStatsInput,
  success: PullRequestListStatsResult,
  error: PullRequestRpcError,
});

const WsPullRequestsFilterOptionsRpc = Rpc.make(WS_METHODS.pullRequestsFilterOptions, {
  payload: PullRequestFilterOptionsInput,
  success: PullRequestFilterOptions,
  error: PullRequestRpcError,
});

const WsPullRequestsRoutingRpc = Rpc.make(WS_METHODS.pullRequestsRouting, {
  payload: PullRequestRef,
  success: PullRequestRoutingResult,
  error: PullRequestRpcError,
});

const WsPullRequestsRoutingIdentityRpc = Rpc.make(WS_METHODS.pullRequestsRoutingIdentity, {
  payload: PullRequestRoutingIdentityInput,
  success: PullRequestRoutingIdentityResult,
  error: PullRequestRpcError,
});

const WsPullRequestsSummaryRpc = Rpc.make(WS_METHODS.pullRequestsSummary, {
  payload: PullRequestRef,
  success: PullRequestSummary,
  error: PullRequestRpcError,
});

const WsPullRequestsStackRpc = Rpc.make(WS_METHODS.pullRequestsStack, {
  payload: PullRequestRef,
  success: Schema.NullOr(PullRequestStack),
  error: PullRequestRpcError,
});

const WsPullRequestsLinkedThreadsRpc = Rpc.make(WS_METHODS.pullRequestsLinkedThreads, {
  payload: PullRequestRef,
  success: PullRequestLinkedThreadsResult,
  error: PullRequestRpcError,
});

const WsPullRequestsDetailRpc = Rpc.make(WS_METHODS.pullRequestsDetail, {
  payload: PullRequestRef,
  success: PullRequestDetail,
  error: PullRequestRpcError,
});

const WsPullRequestsPreviewRpc = Rpc.make(WS_METHODS.pullRequestsPreview, {
  payload: PullRequestRef,
  success: PullRequestPreview,
  error: PullRequestRpcError,
});

const WsPullRequestsChecksRpc = Rpc.make(WS_METHODS.pullRequestsChecks, {
  payload: PullRequestRef,
  success: Schema.NullOr(PullRequestChecks),
  error: PullRequestRpcError,
});

const WsPullRequestsActivityRpc = Rpc.make(WS_METHODS.pullRequestsActivity, {
  payload: PullRequestRef,
  success: PullRequestActivity,
  error: PullRequestRpcError,
});

const WsPullRequestsArtifactsRpc = Rpc.make(WS_METHODS.pullRequestsArtifacts, {
  payload: PullRequestArtifactsInput,
  success: PullRequestArtifacts,
  error: PullRequestRpcError,
});

const WsPullRequestsReviewGuideRpc = Rpc.make(WS_METHODS.pullRequestsReviewGuide, {
  payload: PullRequestRef,
  success: PullRequestReviewGuideResult,
  error: PullRequestRpcError,
});

const WsPullRequestsGenerateReviewGuideRpc = Rpc.make(WS_METHODS.pullRequestsGenerateReviewGuide, {
  payload: PullRequestRef,
  success: PullRequestReviewGuideResult,
  error: PullRequestRpcError,
});

const WsPullRequestsThreadCommentsRpc = Rpc.make(WS_METHODS.pullRequestsThreadComments, {
  payload: PullRequestThreadCommentsInput,
  success: PullRequestThreadCommentsResult,
  error: PullRequestRpcError,
});

const WsPullRequestsDiffFileContentsRpc = Rpc.make(WS_METHODS.pullRequestsDiffFileContents, {
  payload: PullRequestDiffFileContentsInput,
  success: PullRequestDiffFileContentsResult,
  error: PullRequestRpcError,
});

const WsPullRequestsFilesViewedRpc = Rpc.make(WS_METHODS.pullRequestsFilesViewed, {
  payload: PullRequestRef,
  success: PullRequestFilesViewedResult,
  error: PullRequestRpcError,
});

const WsPullRequestsChangeBreakdownRpc = Rpc.make(WS_METHODS.pullRequestsChangeBreakdown, {
  payload: PullRequestRef,
  success: PullRequestChangeBreakdown,
  error: PullRequestRpcError,
});

const WsPullRequestsSetFilesViewedRpc = Rpc.make(WS_METHODS.pullRequestsSetFilesViewed, {
  payload: PullRequestSetFilesViewedInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsRunActionRpc = Rpc.make(WS_METHODS.pullRequestsRunAction, {
  payload: PullRequestActionInput,
  // Undefined unless asked for with replyWithSummary, or when the host's reply lacked it.
  success: Schema.UndefinedOr(PullRequestSummary),
  error: PullRequestRpcError,
});

const WsPullRequestsUpdateRpc = Rpc.make(WS_METHODS.pullRequestsUpdate, {
  payload: PullRequestUpdateInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsCommentRpc = Rpc.make(WS_METHODS.pullRequestsComment, {
  payload: PullRequestCommentInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsUpdateCommentRpc = Rpc.make(WS_METHODS.pullRequestsUpdateComment, {
  payload: PullRequestCommentUpdateInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsSubmitReviewRpc = Rpc.make(WS_METHODS.pullRequestsSubmitReview, {
  payload: PullRequestSubmitReviewInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsReplyToThreadRpc = Rpc.make(WS_METHODS.pullRequestsReplyToThread, {
  payload: PullRequestThreadReplyInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsSetThreadResolutionRpc = Rpc.make(WS_METHODS.pullRequestsSetThreadResolution, {
  payload: PullRequestThreadResolutionInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsSetReactionRpc = Rpc.make(WS_METHODS.pullRequestsSetReaction, {
  payload: PullRequestReactionInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsInvalidateRpc = Rpc.make(WS_METHODS.pullRequestsInvalidate, {
  payload: PullRequestInvalidateInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsReportStateRpc = Rpc.make(WS_METHODS.pullRequestsReportState, {
  payload: PullRequestReportStateInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsSubscribeRefreshesRpc = Rpc.make(WS_METHODS.pullRequestsSubscribeRefreshes, {
  payload: PullRequestSubscribeRefreshesInput,
  success: PullRequestRefreshSignal,
  error: EnvironmentAuthorizationError,
  stream: true,
});

// Separate from the refreshes above so linked-thread changes don't refetch forge-backed reads.
const WsPullRequestsSubscribeLinkedThreadRefreshesRpc = Rpc.make(
  WS_METHODS.pullRequestsSubscribeLinkedThreadRefreshes,
  {
    payload: Schema.Struct({}),
    success: NonNegativeInt,
    error: EnvironmentAuthorizationError,
    stream: true,
  },
);

// Fetch reviewer candidates only when the menu opens to avoid unused host requests.
const WsPullRequestsReviewerCandidatesRpc = Rpc.make(WS_METHODS.pullRequestsReviewerCandidates, {
  payload: PullRequestReviewerCandidatesInput,
  success: PullRequestReviewerCandidateList,
  error: PullRequestRpcError,
});

const WsPullRequestsRequestReviewersRpc = Rpc.make(WS_METHODS.pullRequestsRequestReviewers, {
  payload: PullRequestReviewerRequestInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsLabelCandidatesRpc = Rpc.make(WS_METHODS.pullRequestsLabelCandidates, {
  payload: PullRequestRef,
  success: PullRequestLabelCandidateList,
  error: PullRequestRpcError,
});

const WsPullRequestsSetLabelsRpc = Rpc.make(WS_METHODS.pullRequestsSetLabels, {
  payload: PullRequestLabelChangeInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const IssueRpcError = Schema.Union([
  IssueUnavailableError,
  IssueOperationError,
  EnvironmentAuthorizationError,
]);

const WsIssuesListRpc = Rpc.make(WS_METHODS.issuesList, {
  payload: IssueListInput,
  success: IssueListResult,
  error: IssueRpcError,
});

const WsIssuesSummariesRpc = Rpc.make(WS_METHODS.issuesSummaries, {
  payload: IssueSummariesInput,
  success: Schema.Array(IssueSummary),
  error: IssueRpcError,
});

const WsIssuesDetailRpc = Rpc.make(WS_METHODS.issuesDetail, {
  payload: IssueDetailInput,
  success: IssueDetail,
  error: IssueRpcError,
});

/** Older comments, one page at a time, past the cursor the detail handed over. */
const WsIssuesLinkedThreadsRpc = Rpc.make(WS_METHODS.issuesLinkedThreads, {
  payload: ThreadIssueKey,
  success: IssueLinkedThreadsResult,
  error: IssueRpcError,
});

const WsIssuesCommentsRpc = Rpc.make(WS_METHODS.issuesComments, {
  payload: IssueCommentsPageInput,
  success: IssueCommentsPage,
  error: IssueRpcError,
});

const WsIssuesTemplatesRpc = Rpc.make(WS_METHODS.issuesTemplates, {
  payload: IssueScopeRef,
  success: IssueTemplateList,
  error: IssueRpcError,
});

/** Read when a label or assignee picker opens, not with every issue. */
const WsIssuesCandidatesRpc = Rpc.make(WS_METHODS.issuesCandidates, {
  payload: IssueCandidatesInput,
  success: IssueCandidates,
  error: IssueRpcError,
});

const WsIssuesCreateRpc = Rpc.make(WS_METHODS.issuesCreate, {
  payload: IssueCreateInput,
  success: IssueCreateResult,
  error: IssueRpcError,
});

const WsIssuesCommentRpc = Rpc.make(WS_METHODS.issuesComment, {
  payload: IssueCommentInput,
  success: Schema.Void,
  error: IssueRpcError,
});

const WsIssuesUpdateRpc = Rpc.make(WS_METHODS.issuesUpdate, {
  payload: IssueUpdateInput,
  success: Schema.Void,
  error: IssueRpcError,
});

const WsIssuesSetStateRpc = Rpc.make(WS_METHODS.issuesSetState, {
  payload: IssueSetStateInput,
  success: Schema.Void,
  error: IssueRpcError,
});

const WsIssuesReactRpc = Rpc.make(WS_METHODS.issuesReact, {
  payload: IssueReactionInput,
  success: Schema.Void,
  error: IssueRpcError,
});

const IssueTrackerRpcError = Schema.Union([
  IssueTrackerConnectionError,
  EnvironmentAuthorizationError,
]);

/** Every standalone tracker this server ships, each with its connection probed afresh. */
const WsIssueTrackersListRpc = Rpc.make(WS_METHODS.issueTrackersList, {
  payload: Schema.Struct({}),
  success: IssueTrackerConnectionList,
  error: IssueTrackerRpcError,
});

/**
 * Verifies the credential against the tracker before storing it; the result is the new status.
 * A null token disconnects, which also unbinds every project that pointed at the tracker.
 */
const WsIssueTrackersConnectRpc = Rpc.make(WS_METHODS.issueTrackersConnect, {
  payload: IssueTrackerConnectInput,
  success: IssueTrackerConnection,
  error: IssueTrackerRpcError,
});

const WsIssueTrackersBindProjectRpc = Rpc.make(WS_METHODS.issueTrackersBindProject, {
  payload: IssueTrackerBindProjectInput,
  success: Schema.Void,
  error: IssueTrackerRpcError,
});

const WsSourceControlLookupRepositoryRpc = Rpc.make(WS_METHODS.sourceControlLookupRepository, {
  payload: SourceControlRepositoryLookupInput,
  success: SourceControlRepositoryInfo,
  error: Schema.Union([SourceControlRepositoryError, EnvironmentAuthorizationError]),
});

const WsSourceControlCloneRepositoryRpc = Rpc.make(WS_METHODS.sourceControlCloneRepository, {
  payload: SourceControlCloneRepositoryInput,
  success: SourceControlCloneRepositoryResult,
  error: Schema.Union([SourceControlRepositoryError, EnvironmentAuthorizationError]),
});

// Starts a device-flow sign-in the server finishes on its own, so a client can leave meanwhile.
const WsSourceControlSignInStartRpc = Rpc.make(WS_METHODS.sourceControlSignInStart, {
  payload: SourceControlSignInInput,
  success: SourceControlSignInPrompt,
  error: Schema.Union([SourceControlSignInError, EnvironmentAuthorizationError]),
});

// Resolves when the sign-in `signInStart` began ends, however long the user takes.
const WsSourceControlSignInWaitRpc = Rpc.make(WS_METHODS.sourceControlSignInWait, {
  payload: SourceControlSignInInput,
  success: SourceControlSignInResult,
  error: Schema.Union([SourceControlSignInError, EnvironmentAuthorizationError]),
});

// Ends the sign-in `signInStart` began, so approving the code afterwards signs nothing in.
const WsSourceControlSignInCancelRpc = Rpc.make(WS_METHODS.sourceControlSignInCancel, {
  payload: SourceControlSignInInput,
  success: Schema.Void,
  error: Schema.Union([SourceControlSignInError, EnvironmentAuthorizationError]),
});

const WsSourceControlAppAccessRpc = Rpc.make(WS_METHODS.sourceControlAppAccess, {
  payload: SourceControlAppAccessInput,
  success: SourceControlAppAccess,
  error: EnvironmentAuthorizationError,
});

// False when the server's forge account has not starred the repository or the forge cannot say.
const WsSourceControlStarredRpc = Rpc.make(WS_METHODS.sourceControlStarred, {
  payload: SourceControlStarredInput,
  success: Schema.Boolean,
  error: EnvironmentAuthorizationError,
});

// Stars the repository as the server's forge account. False when the forge refused or cannot star.
const WsSourceControlStarRpc = Rpc.make(WS_METHODS.sourceControlStar, {
  payload: SourceControlStarredInput,
  success: Schema.Boolean,
  error: EnvironmentAuthorizationError,
});

// Returns when the project exists and cloning starts; progress uses the subscription.
const WsProjectCloneStartRpc = Rpc.make(WS_METHODS.projectCloneStart, {
  payload: ProjectCloneStartInput,
  success: ProjectCloneStartResult,
  error: Schema.Union([
    SourceControlRepositoryError,
    OrchestrationDispatchCommandError,
    EnvironmentAuthorizationError,
  ]),
});

const WsProjectCloneCancelRpc = Rpc.make(WS_METHODS.projectCloneCancel, {
  payload: ProjectCloneActionInput,
  success: ProjectCloneActionResult,
  error: EnvironmentAuthorizationError,
});

const WsProjectCloneRetryRpc = Rpc.make(WS_METHODS.projectCloneRetry, {
  payload: ProjectCloneActionInput,
  success: ProjectCloneActionResult,
  error: Schema.Union([SourceControlRepositoryError, EnvironmentAuthorizationError]),
});

const WsSubscribeProjectClonesRpc = Rpc.make(WS_METHODS.subscribeProjectClones, {
  payload: ProjectCloneSubscribeInput,
  success: ProjectCloneListEvent,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsSourceControlPublishRepositoryRpc = Rpc.make(WS_METHODS.sourceControlPublishRepository, {
  payload: SourceControlPublishRepositoryInput,
  success: SourceControlPublishRepositoryResult,
  error: Schema.Union([SourceControlRepositoryError, EnvironmentAuthorizationError]),
});

const WsSourceControlPublishHostRpc = Rpc.make(WS_METHODS.sourceControlPublishHost, {
  payload: SourceControlPublishHostInput,
  success: SourceControlPublishHostResult,
  error: Schema.Union([SourceControlRepositoryError, EnvironmentAuthorizationError]),
});

const WsProjectsSearchEntriesRpc = Rpc.make(WS_METHODS.projectsSearchEntries, {
  payload: ProjectSearchEntriesInput,
  success: ProjectSearchEntriesResult,
  error: Schema.Union([ProjectSearchEntriesError, EnvironmentAuthorizationError]),
});

const WsProjectsSearchContentsRpc = Rpc.make(WS_METHODS.projectsSearchContents, {
  payload: ProjectSearchContentsInput,
  success: ProjectSearchContentsResult,
  error: Schema.Union([ProjectSearchContentsError, EnvironmentAuthorizationError]),
});

const WsProjectsListEntriesRpc = Rpc.make(WS_METHODS.projectsListEntries, {
  payload: ProjectListEntriesInput,
  success: ProjectListEntriesResult,
  error: Schema.Union([ProjectListEntriesError, EnvironmentAuthorizationError]),
});

const WsProjectsListIgnoredFilesRpc = Rpc.make(WS_METHODS.projectsListIgnoredFiles, {
  payload: ProjectListIgnoredFilesInput,
  success: ProjectListIgnoredFilesResult,
  error: Schema.Union([ProjectListEntriesError, EnvironmentAuthorizationError]),
});

const WsProjectsReadFileRpc = Rpc.make(WS_METHODS.projectsReadFile, {
  payload: ProjectReadFileInput,
  success: ProjectReadFileResult,
  error: Schema.Union([ProjectReadFileError, EnvironmentAuthorizationError]),
});

const WsProjectsWriteFileRpc = Rpc.make(WS_METHODS.projectsWriteFile, {
  payload: ProjectWriteFileInput,
  success: ProjectWriteFileResult,
  error: Schema.Union([ProjectWriteFileError, EnvironmentAuthorizationError]),
});

const WsProjectsMutateRpc = Rpc.make(WS_METHODS.projectsMutate, {
  payload: ProjectMutation,
  success: Project,
  error: Schema.Union([ProjectMutationError, EnvironmentAuthorizationError]),
});

const WsProjectsEnsureScratchRpc = Rpc.make(WS_METHODS.projectsEnsureScratch, {
  payload: Schema.Struct({}),
  success: ProjectEnsureScratchResult,
  error: Schema.Union([OrchestrationDispatchCommandError, EnvironmentAuthorizationError]),
});

const WsProjectsCreateNewRpc = Rpc.make(WS_METHODS.projectsCreateNew, {
  payload: ProjectCreateNewInput,
  success: ProjectCreateNewResult,
  error: Schema.Union([OrchestrationDispatchCommandError, EnvironmentAuthorizationError]),
});

const WsProjectsCreateFromThreadRpc = Rpc.make(WS_METHODS.projectsCreateFromThread, {
  payload: ProjectCreateFromThreadInput,
  success: ProjectCreateFromThreadResult,
  error: Schema.Union([OrchestrationDispatchCommandError, EnvironmentAuthorizationError]),
});

export const ThreadWorkspaceDestination = Schema.Union([
  Schema.Struct({ type: Schema.Literal("project"), projectId: ProjectId }),
  Schema.Struct({ type: Schema.Literal("scratch") }),
  Schema.Struct({ type: Schema.Literal("directory"), path: TrimmedNonEmptyString }),
  Schema.Struct({ type: Schema.Literal("project-directory"), path: TrimmedNonEmptyString }),
]);
export type ThreadWorkspaceDestination = typeof ThreadWorkspaceDestination.Type;

const WsThreadsMoveWorkspaceRpc = Rpc.make(WS_METHODS.threadsMoveWorkspace, {
  payload: Schema.Struct({
    threadId: ThreadId,
    target: ThreadWorkspaceDestination,
  }),
  success: Schema.Struct({ projectId: ProjectId, cwd: TrimmedNonEmptyString }),
  error: Schema.Union([OrchestrationDispatchCommandError, EnvironmentAuthorizationError]),
});

const WsShellOpenInEditorRpc = Rpc.make(WS_METHODS.shellOpenInEditor, {
  payload: LaunchEditorInput,
  error: Schema.Union([ExternalLauncherError, EnvironmentAuthorizationError]),
});

const WsFilesystemGetMetadataRpc = Rpc.make(WS_METHODS.filesystemGetMetadata, {
  payload: FilesystemGetMetadataInput,
  success: FilesystemGetMetadataResult,
  error: EnvironmentAuthorizationError,
});

const WsFilesystemBrowseRpc = Rpc.make(WS_METHODS.filesystemBrowse, {
  payload: FilesystemBrowseInput,
  success: FilesystemBrowseResult,
  error: Schema.Union([FilesystemBrowseError, EnvironmentAuthorizationError]),
});

const WsFilesystemListDrivesRpc = Rpc.make(WS_METHODS.filesystemListDrives, {
  payload: Schema.Struct({}),
  success: FilesystemListDrivesResult,
  error: EnvironmentAuthorizationError,
});

const WsFilesystemCreateFolderRpc = Rpc.make(WS_METHODS.filesystemCreateFolder, {
  payload: FilesystemCreateFolderInput,
  success: FilesystemCreateFolderResult,
  error: Schema.Union([FilesystemCreateFolderError, EnvironmentAuthorizationError]),
});

const WsWorkspaceListFoldersRpc = Rpc.make(WS_METHODS.workspaceListFolders, {
  payload: WorkspaceListFoldersInput,
  success: WorkspaceListFoldersResult,
  error: Schema.Union([WorkspaceFoldersError, EnvironmentAuthorizationError]),
});

const WsWorkspaceScanFoldersRpc = Rpc.make(WS_METHODS.workspaceScanFolders, {
  payload: WorkspaceScanFoldersInput,
  success: WorkspaceScanFoldersResult,
  error: Schema.Union([WorkspaceFoldersError, EnvironmentAuthorizationError]),
});

const WsWorkspaceTaskFolderRpc = Rpc.make(WS_METHODS.workspaceTaskFolder, {
  payload: WorkspaceTaskFolderInput,
  success: WorkspaceTaskFolderResult,
  error: Schema.Union([TaskFolderError, EnvironmentAuthorizationError]),
});

const WsWorkspaceAddTaskFolderRepositoryRpc = Rpc.make(
  WS_METHODS.workspaceAddTaskFolderRepository,
  {
    payload: WorkspaceAddTaskFolderRepositoryInput,
    success: TaskFolder,
    error: Schema.Union([TaskFolderError, EnvironmentAuthorizationError]),
  },
);

const WsWorkspaceLayoutCommandsRpc = Rpc.make(WS_METHODS.workspaceLayoutCommands, {
  payload: WorkspaceLayoutCommandsInput,
  success: WorkspaceLayoutCommandsResult,
  error: Schema.Union([TaskFolderError, EnvironmentAuthorizationError]),
});

const WsWorkspaceApproveLayoutCommandsRpc = Rpc.make(WS_METHODS.workspaceApproveLayoutCommands, {
  payload: WorkspaceApproveLayoutCommandsInput,
  success: WorkspaceLayoutCommandsResult,
  error: Schema.Union([TaskFolderError, EnvironmentAuthorizationError]),
});

const WsAgentSessionsScanRpc = Rpc.make(WS_METHODS.agentSessionsScan, {
  payload: AgentSessionScanInput,
  success: AgentSessionScanResult,
  error: Schema.Union([AgentSessionScanError, EnvironmentAuthorizationError]),
});

const WsAgentSessionsImportRpc = Rpc.make(WS_METHODS.agentSessionsImport, {
  payload: AgentSessionImportInput,
  success: AgentSessionImportResult,
  error: Schema.Union([
    AgentSessionImportProjectChangedError,
    AgentSessionImportProjectNotFoundError,
    AgentSessionScanError,
    EnvironmentAuthorizationError,
  ]),
});

const WsAssetsCreateUrlRpc = Rpc.make(WS_METHODS.assetsCreateUrl, {
  payload: AssetCreateUrlInput,
  success: AssetCreateUrlResult,
  error: Schema.Union([AssetAccessError, EnvironmentAuthorizationError]),
});

const WsAssetsPersistChatAttachmentsRpc = Rpc.make(WS_METHODS.assetsPersistChatAttachments, {
  payload: PersistChatAttachmentsInput,
  success: PersistChatAttachmentsResult,
  error: Schema.Union([PersistChatAttachmentsError, EnvironmentAuthorizationError]),
});

const WsAttachmentsCreateUploadUrlRpc = Rpc.make(WS_METHODS.attachmentsCreateUploadUrl, {
  payload: AttachmentCreateUploadUrlInput,
  success: AttachmentCreateUploadUrlResult,
  error: Schema.Union([AttachmentUploadSigningKeyError, EnvironmentAuthorizationError]),
});

const WsAttachmentsDeleteRpc = Rpc.make(WS_METHODS.attachmentsDelete, {
  payload: AttachmentDeleteInput,
  error: EnvironmentAuthorizationError,
});

const WsMcpAppsCallToolRpc = Rpc.make(WS_METHODS.mcpAppsCallTool, {
  payload: McpAppCallToolInput,
  success: McpAppCallToolResult,
  error: Schema.Union([McpAppRequestError, EnvironmentAuthorizationError]),
});

const WsMcpAppsToolInfoRpc = Rpc.make(WS_METHODS.mcpAppsToolInfo, {
  payload: McpAppToolInfoInput,
  success: McpAppToolInfo,
  error: Schema.Union([McpAppRequestError, EnvironmentAuthorizationError]),
});

const WsMcpAppsUpdateModelContextRpc = Rpc.make(WS_METHODS.mcpAppsUpdateModelContext, {
  payload: McpAppUpdateModelContextInput,
  error: Schema.Union([McpAppRequestError, EnvironmentAuthorizationError]),
});

const WsMcpAppsReadResourceRpc = Rpc.make(WS_METHODS.mcpAppsReadResource, {
  payload: McpAppReadResourceInput,
  success: McpAppReadResourceResult,
  error: Schema.Union([McpAppRequestError, EnvironmentAuthorizationError]),
});

const WsProviderUploadFeedbackRpc = Rpc.make(WS_METHODS.providerUploadFeedback, {
  payload: ProviderUploadFeedbackInput,
  success: ProviderUploadFeedbackResult,
  error: Schema.Union([ProviderUploadFeedbackError, EnvironmentAuthorizationError]),
});

const WsProviderMcpSignInStartRpc = Rpc.make(WS_METHODS.providerMcpSignInStart, {
  payload: ProviderMcpSignInStartInput,
  success: ProviderMcpSignInStartResult,
  error: Schema.Union([ProviderMcpSignInError, EnvironmentAuthorizationError]),
});

const WsProviderMcpSignInCompleteRpc = Rpc.make(WS_METHODS.providerMcpSignInComplete, {
  payload: ProviderMcpSignInCompleteInput,
  success: ProviderMcpSignInCompleteResult,
  error: Schema.Union([ProviderMcpSignInError, EnvironmentAuthorizationError]),
});

const WsMcpGatewayServersRpc = Rpc.make(WS_METHODS.mcpGatewayServers, {
  payload: McpGatewayServersInput,
  success: McpGatewayServers,
  error: Schema.Union([ServerSettingsError, EnvironmentAuthorizationError]),
});

const WsMcpServerIconsRpc = Rpc.make(WS_METHODS.mcpServerIcons, {
  payload: Schema.Struct({}),
  success: McpServerIcons,
  error: Schema.Union([ServerSettingsError, EnvironmentAuthorizationError]),
});

const WsMcpGatewaySignInStartRpc = Rpc.make(WS_METHODS.mcpGatewaySignInStart, {
  payload: McpGatewayServerInput,
  success: McpGatewaySignInStartResult,
  error: Schema.Union([ProviderMcpSignInError, EnvironmentAuthorizationError]),
});

const WsMcpGatewaySignInCompleteRpc = Rpc.make(WS_METHODS.mcpGatewaySignInComplete, {
  payload: McpGatewaySignInCompleteInput,
  success: ProviderMcpSignInCompleteResult,
  error: Schema.Union([ProviderMcpSignInError, EnvironmentAuthorizationError]),
});

const WsMcpGatewaySignOutRpc = Rpc.make(WS_METHODS.mcpGatewaySignOut, {
  payload: McpGatewaySignOutInput,
  success: Schema.Void,
  error: Schema.Union([ProviderMcpSignInError, EnvironmentAuthorizationError]),
});

const WsMcpSignInWatchRpc = Rpc.make(WS_METHODS.mcpSignInWatch, {
  payload: McpSignInWatchInput,
  success: McpSignInProgress,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsSubscribeVcsBranchRpc = Rpc.make(WS_METHODS.subscribeVcsBranch, {
  payload: VcsStatusInput,
  success: VcsBranchStatus,
  error: Schema.Union([GitManagerServiceError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsVcsRefreshBranchRpc = Rpc.make(WS_METHODS.vcsRefreshBranch, {
  payload: VcsStatusInput,
  success: Schema.Void,
  error: Schema.Union([GitManagerServiceError, EnvironmentAuthorizationError]),
});

const WsSubscribeVcsStatusRpc = Rpc.make(WS_METHODS.subscribeVcsStatus, {
  payload: VcsStatusSubscriptionInput,
  success: VcsStatusStreamEvent,
  error: Schema.Union([GitManagerServiceError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsVcsPullRpc = Rpc.make(WS_METHODS.vcsPull, {
  payload: VcsPullInput,
  success: VcsPullResult,
  error: Schema.Union([GitCommandError, EnvironmentAuthorizationError]),
});

const WsVcsRefreshStatusRpc = Rpc.make(WS_METHODS.vcsRefreshStatus, {
  payload: Schema.Struct({
    ...VcsStatusInput.fields,
    localOnly: Schema.optional(Schema.Boolean),
    /** Omit the full status body when updates already arrive over `subscribeVcsStatus`. */
    omitResult: Schema.optional(Schema.Boolean),
  }),
  success: VcsRefreshStatusResponse,
  error: Schema.Union([GitManagerServiceError, EnvironmentAuthorizationError]),
});

const WsSubscribeWorktreeSetupRpc = Rpc.make(WS_METHODS.subscribeWorktreeSetup, {
  payload: WorktreeSetupSubscribeInput,
  success: WorktreeSetupStreamEvent,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsWorktreeSetupCancelRpc = Rpc.make(WS_METHODS.worktreeSetupCancel, {
  payload: WorktreeSetupCancelInput,
  success: WorktreeSetupCancelResult,
  error: EnvironmentAuthorizationError,
});

const WsGitRunStackedActionRpc = Rpc.make(WS_METHODS.gitRunStackedAction, {
  payload: GitRunStackedActionInput,
  success: GitActionProgressEvent,
  error: Schema.Union([GitManagerServiceError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsGitResolvePullRequestRpc = Rpc.make(WS_METHODS.gitResolvePullRequest, {
  payload: GitPullRequestRefInput,
  success: GitResolvePullRequestResult,
  error: Schema.Union([GitManagerServiceError, EnvironmentAuthorizationError]),
});

const WsGitPreparePullRequestThreadRpc = Rpc.make(WS_METHODS.gitPreparePullRequestThread, {
  payload: GitPreparePullRequestThreadInput,
  success: GitPreparePullRequestThreadResult,
  error: Schema.Union([GitManagerServiceError, EnvironmentAuthorizationError]),
});

const WsVcsListRefsRpc = Rpc.make(WS_METHODS.vcsListRefs, {
  payload: VcsListRefsInput,
  success: VcsListRefsResult,
  error: Schema.Union([GitCommandError, EnvironmentAuthorizationError]),
});

const WsVcsCreateWorktreeRpc = Rpc.make(WS_METHODS.vcsCreateWorktree, {
  // Worktrees use the managed folder; required null path preserves compatibility with older servers.
  payload: Schema.Struct({ ...VcsCreateWorktreeInput.fields, path: Schema.Null }),
  success: VcsCreateWorktreeResult,
  error: Schema.Union([GitCommandError, EnvironmentAuthorizationError]),
});

const WsVcsRemoveWorktreeRpc = Rpc.make(WS_METHODS.vcsRemoveWorktree, {
  payload: VcsRemoveWorktreeInput,
  error: Schema.Union([GitCommandError, EnvironmentAuthorizationError]),
});

const WsVcsCreateRefRpc = Rpc.make(WS_METHODS.vcsCreateRef, {
  payload: VcsCreateRefInput,
  success: VcsCreateRefResult,
  error: Schema.Union([GitCommandError, EnvironmentAuthorizationError]),
});

const WsVcsSwitchRefRpc = Rpc.make(WS_METHODS.vcsSwitchRef, {
  payload: VcsSwitchRefInput,
  success: VcsSwitchRefResult,
  error: Schema.Union([GitCommandError, EnvironmentAuthorizationError]),
});

const WsVcsInitRpc = Rpc.make(WS_METHODS.vcsInit, {
  payload: VcsInitInput,
  error: Schema.Union([VcsError, EnvironmentAuthorizationError]),
});

const WsReviewGetBranchCommitsRpc = Rpc.make(WS_METHODS.reviewGetBranchCommits, {
  payload: ReviewBranchCommitsInput,
  success: ReviewBranchCommitsResult,
  error: Schema.Union([ReviewDiffPreviewError, EnvironmentAuthorizationError]),
});

const WsReviewGetDiffPreviewRpc = Rpc.make(WS_METHODS.reviewGetDiffPreview, {
  payload: ReviewDiffPreviewInput,
  success: ReviewDiffPreviewResult,
  error: Schema.Union([ReviewDiffPreviewError, EnvironmentAuthorizationError]),
});

const WsReviewGetDiffFileContentsRpc = Rpc.make(WS_METHODS.reviewGetDiffFileContents, {
  payload: ReviewDiffFileContentsInput,
  success: ReviewDiffFileContentsResult,
  error: Schema.Union([ReviewDiffPreviewError, EnvironmentAuthorizationError]),
});

const WsTerminalOpenRpc = Rpc.make(WS_METHODS.terminalOpen, {
  payload: TerminalOpenInput,
  success: TerminalSessionSnapshot,
  error: Schema.Union([TerminalError, EnvironmentAuthorizationError]),
});

const WsTerminalAttachRpc = Rpc.make(WS_METHODS.terminalAttach, {
  payload: TerminalAttachInput,
  success: TerminalAttachStreamEvent,
  error: Schema.Union([TerminalError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsTerminalObserveRpc = Rpc.make(WS_METHODS.terminalObserve, {
  payload: TerminalObserveInput,
  success: TerminalAttachStreamEvent,
  error: Schema.Union([TerminalError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsTerminalWriteRpc = Rpc.make(WS_METHODS.terminalWrite, {
  payload: TerminalWriteInput,
  error: Schema.Union([TerminalError, EnvironmentAuthorizationError]),
});

const WsTerminalResizeRpc = Rpc.make(WS_METHODS.terminalResize, {
  payload: TerminalResizeInput,
  error: Schema.Union([TerminalError, EnvironmentAuthorizationError]),
});

const WsTerminalClearRpc = Rpc.make(WS_METHODS.terminalClear, {
  payload: TerminalClearInput,
  error: Schema.Union([TerminalError, EnvironmentAuthorizationError]),
});

const WsTerminalCloseRpc = Rpc.make(WS_METHODS.terminalClose, {
  payload: TerminalCloseInput,
  error: Schema.Union([TerminalError, EnvironmentAuthorizationError]),
});

const WsPreviewOpenRpc = Rpc.make(WS_METHODS.previewOpen, {
  payload: PreviewOpenInput,
  success: PreviewSessionSnapshot,
  error: Schema.Union([PreviewError, EnvironmentAuthorizationError]),
});

const WsPreviewResizeRpc = Rpc.make(WS_METHODS.previewResize, {
  payload: PreviewResizeInput,
  success: PreviewSessionSnapshot,
  error: Schema.Union([PreviewError, EnvironmentAuthorizationError]),
});

const WsPreviewAdjustRpc = Rpc.make(WS_METHODS.previewAdjust, {
  payload: PreviewAdjustInput,
  success: PreviewSessionSnapshot,
  error: Schema.Union([PreviewError, EnvironmentAuthorizationError]),
});

const WsPreviewCloseRpc = Rpc.make(WS_METHODS.previewClose, {
  payload: PreviewCloseInput,
  error: Schema.Union([PreviewError, EnvironmentAuthorizationError]),
});

const WsPreviewListRpc = Rpc.make(WS_METHODS.previewList, {
  payload: PreviewListInput,
  success: PreviewListResult,
  error: EnvironmentAuthorizationError,
});

const WsPreviewClearProfileRpc = Rpc.make(WS_METHODS.previewClearProfile, {
  payload: PreviewClearProfileInput,
  error: Schema.Union([PreviewClearProfileError, EnvironmentAuthorizationError]),
});

const WsPreviewReportProfilesRpc = Rpc.make(WS_METHODS.previewReportProfiles, {
  payload: PreviewReportProfilesInput,
  error: EnvironmentAuthorizationError,
});

const WsPreviewReportStatusRpc = Rpc.make(WS_METHODS.previewReportStatus, {
  payload: PreviewReportStatusInput,
  error: Schema.Union([PreviewError, EnvironmentAuthorizationError]),
});

const WsSubscribePreviewEventsRpc = Rpc.make(WS_METHODS.subscribePreviewEvents, {
  payload: Schema.Struct({}),
  success: PreviewEvent,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsSubscribeHtmlPreviewThemeRpc = Rpc.make(WS_METHODS.subscribeHtmlPreviewTheme, {
  payload: Schema.Struct({ threadId: ThreadId, theme: HtmlPreviewTheme }),
  success: Schema.Literal(true),
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsPreviewStopLocalServerRpc = Rpc.make(WS_METHODS.previewStopLocalServer, {
  payload: PreviewStopLocalServerInput,
  error: Schema.Union([PreviewStopLocalServerError, EnvironmentAuthorizationError]),
});

const WsSubscribeDiscoveredLocalServersRpc = Rpc.make(WS_METHODS.subscribeDiscoveredLocalServers, {
  payload: Schema.Struct({
    configuredUrls: Schema.optional(ConfiguredLocalServerUrls),
  }),
  success: DiscoveredLocalServerList,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsDeviceTestHostRpc = Rpc.make(WS_METHODS.deviceTestHost, {
  payload: SshDeviceHostConfig,
  success: DeviceHostSummary,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsDeviceEasAccountRpc = Rpc.make(WS_METHODS.deviceEasAccount, {
  payload: DeviceEasAccountInput,
  success: DeviceEasAccount,
  error: Schema.Union([DeviceEasAccountError, EnvironmentAuthorizationError]),
});

const WsDeviceSimlockIdentityRpc = Rpc.make(WS_METHODS.deviceSimlockIdentity, {
  payload: DeviceSimlockIdentityInput,
  success: DeviceSimlockIdentity,
  error: Schema.Union([DeviceSimlockIdentityError, EnvironmentAuthorizationError]),
});

const WsDeviceListRpc = Rpc.make(WS_METHODS.deviceList, {
  payload: DeviceListInput,
  success: DeviceServiceState,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsDeviceConfigureRpc = Rpc.make(WS_METHODS.deviceConfigure, {
  payload: DeviceConfigureInput,
  success: DeviceServiceState,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsDeviceOpenRpc = Rpc.make(WS_METHODS.deviceOpen, {
  payload: DeviceOpenInput,
  success: DeviceSession,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsDeviceCloseRpc = Rpc.make(WS_METHODS.deviceClose, {
  payload: DeviceCloseInput,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsDeviceShutdownRpc = Rpc.make(WS_METHODS.deviceShutdown, {
  payload: DeviceShutdownInput,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsDeviceDetailRpc = Rpc.make(WS_METHODS.deviceDetail, {
  payload: DeviceDetailInput,
  success: DeviceDetail,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsDeviceActionRpc = Rpc.make(WS_METHODS.deviceAction, {
  payload: DeviceActionInput,
  success: DeviceDetail,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsSubscribeDeviceStateRpc = Rpc.make(WS_METHODS.subscribeDeviceState, {
  payload: Schema.Struct({}),
  success: DeviceServiceState,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsOrchestrationV2DispatchCommandRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, {
  payload: OrchestrationV2RpcSchemas.dispatchCommand.input,
  success: OrchestrationV2RpcSchemas.dispatchCommand.output,
  error: Schema.Union([OrchestrationV2DispatchCommandError, EnvironmentAuthorizationError]),
});

const WsOrchestrationV2GetTurnDiffRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.getTurnDiff, {
  payload: OrchestrationV2RpcSchemas.getTurnDiff.input,
  success: OrchestrationV2RpcSchemas.getTurnDiff.output,
  error: Schema.Union([OrchestrationGetTurnDiffError, EnvironmentAuthorizationError]),
});

const WsOrchestrationV2GetFullThreadDiffRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.getFullThreadDiff,
  {
    payload: OrchestrationV2RpcSchemas.getFullThreadDiff.input,
    success: OrchestrationV2RpcSchemas.getFullThreadDiff.output,
    error: Schema.Union([OrchestrationGetFullThreadDiffError, EnvironmentAuthorizationError]),
  },
);

const WsOrchestrationV2SearchThreadRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.searchThread, {
  payload: OrchestrationV2SearchThreadInput,
  success: OrchestrationV2SearchThreadResult,
  error: Schema.Union([OrchestrationV2SearchThreadError, EnvironmentAuthorizationError]),
});

const WsOrchestrationV2SearchThreadStreamRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.searchThreadStream,
  {
    payload: OrchestrationV2SearchThreadInput,
    success: OrchestrationV2SearchThreadResult,
    error: Schema.Union([OrchestrationV2SearchThreadError, EnvironmentAuthorizationError]),
    stream: true,
  },
);

const WsOrchestrationV2SearchThreadsRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.searchThreads, {
  payload: OrchestrationV2SearchThreadsInput,
  success: OrchestrationV2SearchThreadsResult,
  error: Schema.Union([OrchestrationSearchThreadsError, EnvironmentAuthorizationError]),
});

const WsOrchestrationV2GetArchivedShellSnapshotRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot,
  {
    payload: OrchestrationV2RpcSchemas.getArchivedShellSnapshot.input,
    success: OrchestrationV2RpcSchemas.getArchivedShellSnapshot.output,
    error: Schema.Union([OrchestrationV2GetShellSnapshotError, EnvironmentAuthorizationError]),
  },
);

const WsOrchestrationV2GetThreadFamilyRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.getThreadFamily, {
  payload: OrchestrationV2RpcSchemas.getThreadFamily.input,
  success: OrchestrationV2RpcSchemas.getThreadFamily.output,
  error: Schema.Union([OrchestrationV2GetShellSnapshotError, EnvironmentAuthorizationError]),
});

const WsOrchestrationV2GetThreadTitlesRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.getThreadTitles, {
  payload: OrchestrationV2RpcSchemas.getThreadTitles.input,
  success: OrchestrationV2RpcSchemas.getThreadTitles.output,
  error: Schema.Union([OrchestrationV2GetShellSnapshotError, EnvironmentAuthorizationError]),
});

const WsOrchestrationV2GetThreadLinkMetadataRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.getThreadLinkMetadata,
  {
    payload: OrchestrationV2RpcSchemas.getThreadLinkMetadata.input,
    success: OrchestrationV2RpcSchemas.getThreadLinkMetadata.output,
    error: Schema.Union([OrchestrationV2GetShellSnapshotError, EnvironmentAuthorizationError]),
  },
);

const WsOrchestrationV2GetWorktreeThreadIdsRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.getWorktreeThreadIds,
  {
    payload: OrchestrationV2RpcSchemas.getWorktreeThreadIds.input,
    success: OrchestrationV2RpcSchemas.getWorktreeThreadIds.output,
    error: Schema.Union([OrchestrationV2GetShellSnapshotError, EnvironmentAuthorizationError]),
  },
);

const WsOrchestrationV2GetOlderSettledThreadsRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.getOlderSettledThreads,
  {
    payload: OrchestrationV2RpcSchemas.getOlderSettledThreads.input,
    success: OrchestrationV2RpcSchemas.getOlderSettledThreads.output,
    error: Schema.Union([OrchestrationV2GetShellSnapshotError, EnvironmentAuthorizationError]),
  },
);

const WsOrchestrationV2GetThreadProjectionRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
  {
    payload: OrchestrationV2RpcSchemas.getThreadProjection.input,
    success: OrchestrationV2RpcSchemas.getThreadProjection.output,
    error: Schema.Union([OrchestrationV2GetThreadProjectionError, EnvironmentAuthorizationError]),
  },
);

const WsOrchestrationV2StopWorkflowRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.stopWorkflow, {
  payload: OrchestrationV2RpcSchemas.stopWorkflow.input,
  success: OrchestrationV2RpcSchemas.stopWorkflow.output,
  error: Schema.Union([OrchestrationV2StopWorkflowError, EnvironmentAuthorizationError]),
});

const WsOrchestrationV2ForceStopThreadRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.forceStopThread, {
  payload: OrchestrationV2RpcSchemas.forceStopThread.input,
  success: OrchestrationV2RpcSchemas.forceStopThread.output,
  error: Schema.Union([OrchestrationV2ForceStopThreadError, EnvironmentAuthorizationError]),
});

const WsOrchestrationV2GetWorkflowScriptRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.getWorkflowScript,
  {
    payload: OrchestrationV2RpcSchemas.getWorkflowScript.input,
    success: OrchestrationV2RpcSchemas.getWorkflowScript.output,
    error: Schema.Union([OrchestrationGetWorkflowScriptError, EnvironmentAuthorizationError]),
  },
);

const WsOrchestrationV2GetNativeChildWorkRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.getNativeChildWork,
  {
    payload: OrchestrationV2RpcSchemas.getNativeChildWork.input,
    success: OrchestrationV2RpcSchemas.getNativeChildWork.output,
    error: Schema.Union([OrchestrationV2GetNativeChildWorkError, EnvironmentAuthorizationError]),
  },
);

const WsOrchestrationV2GetTurnItemRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.getTurnItem, {
  payload: OrchestrationV2RpcSchemas.getTurnItem.input,
  success: OrchestrationV2RpcSchemas.getTurnItem.output,
  error: Schema.Union([OrchestrationV2GetThreadProjectionError, EnvironmentAuthorizationError]),
});

const WsOrchestrationV2LaunchThreadRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.launchThread, {
  payload: OrchestrationV2RpcSchemas.launchThread.input,
  success: OrchestrationV2RpcSchemas.launchThread.output,
  error: Schema.Union([
    OrchestrationV2ThreadLaunchError,
    AgentdBeforeSendError,
    EnvironmentAuthorizationError,
  ]),
});

export const WsOrchestrationV2SubscribeShellRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.subscribeShell,
  {
    payload: OrchestrationV2RpcSchemas.subscribeShell.input,
    success: OrchestrationV2RpcSchemas.subscribeShell.output,
    error: Schema.Union([OrchestrationV2GetShellSnapshotError, EnvironmentAuthorizationError]),
    stream: true,
  },
);

const WsOrchestrationV2SubscribeThreadRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.subscribeThread, {
  payload: OrchestrationV2RpcSchemas.subscribeThread.input,
  success: OrchestrationV2RpcSchemas.subscribeThread.output,
  error: Schema.Union([OrchestrationV2GetThreadProjectionError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsOrchestrationV2SubscribeCommandOutputRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.subscribeCommandOutput,
  {
    payload: OrchestrationV2RpcSchemas.subscribeCommandOutput.input,
    success: OrchestrationV2RpcSchemas.subscribeCommandOutput.output,
    error: Schema.Union([OrchestrationV2CommandOutputError, EnvironmentAuthorizationError]),
    stream: true,
  },
);

const WsOrchestrationV2SubscribePromptSuggestionRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion,
  {
    payload: OrchestrationV2RpcSchemas.subscribePromptSuggestion.input,
    success: OrchestrationV2RpcSchemas.subscribePromptSuggestion.output,
    error: EnvironmentAuthorizationError,
    stream: true,
  },
);

const WsSubscribeTerminalMetadataRpc = Rpc.make(WS_METHODS.subscribeTerminalMetadata, {
  payload: Schema.Struct({}),
  success: TerminalMetadataStreamEvent,
  error: EnvironmentAuthorizationError,
  stream: true,
});

export const WsSubscribeServerConfigRpc = Rpc.make(WS_METHODS.subscribeServerConfig, {
  payload: Schema.Struct({
    /** Skip keybinding rules and updates for clients without a keybinding UI. */
    omitKeybindings: Schema.optional(Schema.Boolean),
    /** Send only keybinding rules that differ from defaults when `keybindingsDefaultsDigest` matches. */
    keybindingsOverridesOnly: Schema.optional(Schema.Boolean),
    /** Compiled digest of client default keybindings; mismatches fall back to full keybindings. */
    keybindingsDefaultsDigest: Schema.optional(TrimmedNonEmptyString),
    /** Strip default `ServerSettings` fields (`compactSnapshot` / `settingsPatched`) when `settingsDefaultsDigest` matches. */
    sparseSettings: Schema.optional(Schema.Boolean),
    /** Compiled digest of client default `ServerSettings`; mismatches fall back to full settings. */
    settingsDefaultsDigest: Schema.optional(TrimmedNonEmptyString),
    /** Opt-in protects older clients that reject unknown theme event types. */
    environmentThemes: Schema.optional(Schema.Boolean),
    usageLimitSources: Schema.optional(Schema.Boolean),
    hostPressure: Schema.optional(Schema.Boolean),
    /** Advertise client handling before the server offers /usage-limits, or older clients send it as a prompt. */
    usageLimitsCommand: Schema.optional(Schema.Boolean),
    /** Omit per-cwd provider snapshots; the client fetches its cwd through `server.refreshProviders`. */
    workspaceSnapshotsOnDemand: Schema.optional(Schema.Boolean),
    /** With on-demand snapshots, also omit machine slash commands and skills a cwd snapshot replaces. */
    providerCatalogsOnDemand: Schema.optional(Schema.Boolean),
    /**
     * With on-demand catalogs, send a `catalogDigest` in place of the machine slash command names
     * and skills. The client keeps the lists it holds and loads new ones with a cwd snapshot.
     */
    providerCatalogDigests: Schema.optional(Schema.Boolean),
    /** Send provider changes as `providerStatusDeltas`; older clients reject the event type. */
    providerStatusDeltas: Schema.optional(Schema.Boolean),
    /**
     * Send model option descriptors that repeat once, in `modelCapabilityProfiles`, with the models
     * pointing at them by `optionProfileId`. A snapshot that uses it arrives as `compactSnapshot`.
     */
    modelCapabilityProfiles: Schema.optional(Schema.Boolean),
    /** Send late open/endpoint discovery as `discoveryUpdated`; older clients reject the event type. */
    discoveryDeltas: Schema.optional(Schema.Boolean),
    /** Send checkedAt-only provider and usage-limit polls as `checkStampsUpdated`; older clients reject the event type. */
    checkStampDeltas: Schema.optional(Schema.Boolean),
    /**
     * Digest from `serverConfigSnapshotDigest` of the `ServerConfig` this client already holds.
     * When it matches, the server replies with `snapshotUnchanged` instead of resending the
     * snapshot; older servers ignore it and send the full snapshot.
     */
    knownConfigDigest: Schema.optional(TrimmedNonEmptyString),
  }),
  success: ServerConfigStreamEvent,
  error: Schema.Union([KeybindingsConfigError, ServerSettingsError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsSubscribeServerLifecycleRpc = Rpc.make(WS_METHODS.subscribeServerLifecycle, {
  payload: Schema.Struct({}),
  success: ServerLifecycleStreamEvent,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsWorkflowsSubscribeRpc = Rpc.make(WS_METHODS.workflowsSubscribe, {
  payload: WorkflowRunsSubscribeInput,
  success: WorkflowRunsUpdate,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsWorkflowsCountsRpc = Rpc.make(WS_METHODS.workflowsCounts, {
  payload: WorkflowRunsSubscribeInput,
  success: WorkflowCounts,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsWorkflowsGetRpc = Rpc.make(WS_METHODS.workflowsGet, {
  payload: WorkflowRunGetInput,
  success: WorkflowRunDetail,
  error: Schema.Union([WorkflowRequestError, EnvironmentAuthorizationError]),
});

const WsWorkflowsAboutRpc = Rpc.make(WS_METHODS.workflowsAbout, {
  payload: WorkflowRunsAboutInput,
  success: WorkflowRunsAbout,
  error: Schema.Union([WorkflowRequestError, EnvironmentAuthorizationError]),
});

const WsWorkflowsAnswerRpc = Rpc.make(WS_METHODS.workflowsAnswer, {
  payload: WorkflowAnswerInput,
  error: Schema.Union([WorkflowRequestError, EnvironmentAuthorizationError]),
});

const WsWorkflowsResumeRpc = Rpc.make(WS_METHODS.workflowsResume, {
  payload: WorkflowRunResumeInput,
  error: Schema.Union([WorkflowRequestError, EnvironmentAuthorizationError]),
});

const WsWorkflowsCancelRpc = Rpc.make(WS_METHODS.workflowsCancel, {
  payload: WorkflowRunCancelInput,
  error: Schema.Union([WorkflowRequestError, EnvironmentAuthorizationError]),
});

const WsWorkflowsGetDefinitionRpc = Rpc.make(WS_METHODS.workflowsGetDefinition, {
  payload: WorkflowDefinitionGetInput,
  success: WorkflowDefinitionFiles,
  error: EnvironmentAuthorizationError,
});

const WsWorkflowsSaveDefinitionRpc = Rpc.make(WS_METHODS.workflowsSaveDefinition, {
  payload: WorkflowDefinitionSaveInput,
  success: WorkflowDefinitionChangeResult,
  error: EnvironmentAuthorizationError,
});

const WsWorkflowsDeleteDefinitionRpc = Rpc.make(WS_METHODS.workflowsDeleteDefinition, {
  payload: WorkflowDefinitionDeleteInput,
  success: WorkflowDefinitionChangeResult,
  error: EnvironmentAuthorizationError,
});

const WsScheduledTasksSubscribeRpc = Rpc.make(WS_METHODS.scheduledTasksSubscribe, {
  payload: ScheduledTaskListInput,
  success: ScheduledTaskListResult,
  error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsScheduledTasksUpsertRpc = Rpc.make(WS_METHODS.scheduledTasksUpsert, {
  payload: ScheduledTaskUpsertInput,
  success: ScheduledTaskMutationResult,
  error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
});

const WsScheduledTasksSetEnabledRpc = Rpc.make(WS_METHODS.scheduledTasksSetEnabled, {
  payload: ScheduledTaskSetEnabledInput,
  success: ScheduledTaskMutationResult,
  error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
});

const WsScheduledTasksDeleteRpc = Rpc.make(WS_METHODS.scheduledTasksDelete, {
  payload: ScheduledTaskDeleteInput,
  success: ScheduledTaskDeleteResult,
  error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
});

const WsScheduledTasksRunNowRpc = Rpc.make(WS_METHODS.scheduledTasksRunNow, {
  payload: ScheduledTaskRunNowInput,
  success: ScheduledTaskRunNowResult,
  error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
});

const WsScheduledTasksRotateWebhookTokenRpc = Rpc.make(
  WS_METHODS.scheduledTasksRotateWebhookToken,
  {
    payload: ScheduledTaskRotateWebhookTokenInput,
    success: ScheduledTaskMutationResult,
    error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
  },
);

const WsHomeWidgetsSubscribeRpc = Rpc.make(WS_METHODS.homeWidgetsSubscribe, {
  payload: HomeWidgetListInput,
  success: HomeWidgetListResult,
  error: Schema.Union([HomeWidgetError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsHomeWidgetsDeleteRpc = Rpc.make(WS_METHODS.homeWidgetsDelete, {
  payload: HomeWidgetDeleteInput,
  success: HomeWidgetDeleteResult,
  error: Schema.Union([HomeWidgetError, EnvironmentAuthorizationError]),
});

const WsHomeWidgetsApplyEditsRpc = Rpc.make(WS_METHODS.homeWidgetsApplyEdits, {
  payload: HomeWidgetApplyEditsInput,
  success: HomeWidgetApplyEditsResult,
  error: Schema.Union([HomeWidgetError, EnvironmentAuthorizationError]),
});

const WsGuestShareCreateRpc = Rpc.make(WS_METHODS.guestShareCreate, {
  payload: GuestShareCreateInput,
  success: GuestShareCreateResult,
  error: Schema.Union([GuestShareCreateError, EnvironmentAuthorizationError]),
});

const WsSecretsAnswerRequestRpc = Rpc.make(WS_METHODS.secretsAnswerRequest, {
  payload: SecretRequestAnswerInput,
  error: Schema.Union([SecretRequestError, EnvironmentAuthorizationError]),
});

const WsSecretsStorePastedRpc = Rpc.make(WS_METHODS.secretsStorePasted, {
  payload: SecretStorePastedInput,
  success: SecretStorePastedResult,
  error: Schema.Union([SecretRequestError, EnvironmentAuthorizationError]),
});

const WsAgentFeedbackAnswerRequestRpc = Rpc.make(WS_METHODS.agentFeedbackAnswerRequest, {
  payload: AgentFeedbackAnswerInput,
  error: Schema.Union([AgentFeedbackRequestError, EnvironmentAuthorizationError]),
});

const WsScheduledTasksListWebhookDeliveriesRpc = Rpc.make(
  WS_METHODS.scheduledTasksListWebhookDeliveries,
  {
    payload: ScheduledTaskListWebhookDeliveriesInput,
    success: ScheduledTaskListWebhookDeliveriesResult,
    error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
  },
);

const WsScheduledTasksGetWebhookDeliveryRpc = Rpc.make(
  WS_METHODS.scheduledTasksGetWebhookDelivery,
  {
    payload: ScheduledTaskGetWebhookDeliveryInput,
    success: ScheduledTaskGetWebhookDeliveryResult,
    error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
  },
);

const WsSubscribeAuthAccessRpc = Rpc.make(WS_METHODS.subscribeAuthAccess, {
  payload: Schema.Struct({}),
  success: AuthAccessStreamEvent,
  error: Schema.Union([AuthAccessStreamError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsSubscribeResourceTelemetryRpc = Rpc.make(WS_METHODS.subscribeResourceTelemetry, {
  payload: Schema.Struct({}),
  success: ResourceTelemetrySnapshot,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const AgentdRpcError = Schema.Union([AgentdError, EnvironmentAuthorizationError]);

const WsAgentdStatusRpc = Rpc.make(WS_METHODS.agentdStatus, {
  payload: Schema.Struct({}),
  success: AgentdStatus,
  error: AgentdRpcError,
});

const WsAgentdSubscribeTasksRpc = Rpc.make(WS_METHODS.agentdSubscribeTasks, {
  payload: Schema.Struct({}),
  success: Schema.Array(AgentdTaskRow),
  error: AgentdRpcError,
  stream: true,
});

const WsAgentdTaskRpc = Rpc.make(WS_METHODS.agentdTask, {
  payload: AgentdTaskInput,
  success: AgentdTask,
  error: AgentdRpcError,
});

const WsAgentdSubscribeTaskOutputRpc = Rpc.make(WS_METHODS.agentdSubscribeTaskOutput, {
  payload: AgentdTaskInput,
  success: OrchestrationV2CommandOutputFrame,
  error: AgentdRpcError,
  stream: true,
});

const WsAgentdSubscribeTaskProgressRpc = Rpc.make(WS_METHODS.agentdSubscribeTaskProgress, {
  payload: AgentdTaskInput,
  success: AgentdTaskProgress,
  error: AgentdRpcError,
  stream: true,
});

const WsAgentdStopTaskRpc = Rpc.make(WS_METHODS.agentdStopTask, {
  payload: AgentdStopTaskInput,
  success: Schema.Struct({}),
  error: AgentdRpcError,
});

const WsAgentdRecheckTaskRpc = Rpc.make(WS_METHODS.agentdRecheckTask, {
  payload: AgentdTaskInput,
  success: Schema.Struct({}),
  error: AgentdRpcError,
});

// An automatic cloud task that ran out of budget goes on on this machine as a new task.
const WsAgentdContinueTaskRpc = Rpc.make(WS_METHODS.agentdContinueTask, {
  payload: AgentdTaskInput,
  success: AgentdStartTaskResult,
  error: AgentdRpcError,
});

const WsAgentdLinkThreadTaskRpc = Rpc.make(WS_METHODS.agentdLinkThreadTask, {
  payload: AgentdLinkThreadTaskInput,
  success: Schema.Struct({}),
  error: AgentdRpcError,
});

const WsAgentdPullTaskBranchRpc = Rpc.make(WS_METHODS.agentdPullTaskBranch, {
  payload: AgentdPullTaskBranchInput,
  success: AgentdPullTaskBranchResult,
  error: AgentdRpcError,
});

const WsAgentdSetCloudModelSourceRpc = Rpc.make(WS_METHODS.agentdSetCloudModelSource, {
  payload: AgentdCloudModelSourceInput,
  success: Schema.Struct({}),
  error: AgentdRpcError,
});

const WsAgentdStartTaskRpc = Rpc.make(WS_METHODS.agentdStartTask, {
  payload: Schema.Union([AgentdCloudTaskInput, AgentdStartTaskInput]),
  success: AgentdStartTaskResult,
  error: AgentdRpcError,
});

const WsAgentdRetryStartRpc = Rpc.make(WS_METHODS.agentdRetryStart, {
  payload: AgentdRetryStartInput,
  success: AgentdStartTaskResult,
  error: AgentdRpcError,
});

const WsAgentdFolderTrustRpc = Rpc.make(WS_METHODS.agentdFolderTrust, {
  payload: AgentdFolderTrustInput,
  success: AgentdFolderTrust,
  error: AgentdRpcError,
});

const WsAgentdApprovalsRpc = Rpc.make(WS_METHODS.agentdApprovals, {
  payload: Schema.Struct({}),
  success: Schema.Array(AgentdApproval),
  error: AgentdRpcError,
});

const WsAgentdAnswerApprovalRpc = Rpc.make(WS_METHODS.agentdAnswerApproval, {
  payload: AgentdAnswerApprovalInput,
  success: Schema.Struct({}),
  error: AgentdRpcError,
});

const WsAgentdInboxRpc = Rpc.make(WS_METHODS.agentdInbox, {
  payload: Schema.Struct({}),
  success: Schema.Array(AgentdInboxItem),
  error: AgentdRpcError,
});

const WsAgentdPeopleRpc = Rpc.make(WS_METHODS.agentdPeople, {
  payload: AgentdPeopleInput,
  success: AgentdPeople,
  error: AgentdRpcError,
});

const WsAgentdConnectAgentRpc = Rpc.make(WS_METHODS.agentdConnectAgent, {
  payload: AgentdConnectAgentInput,
  success: AgentdCommandOutput,
  error: AgentdRpcError,
});

const WsAgentdJoinTeamRpc = Rpc.make(WS_METHODS.agentdJoinTeam, {
  payload: AgentdJoinTeamInput,
  success: AgentdCommandOutput,
  error: AgentdRpcError,
});

const WsAgentdBackupCreateRpc = Rpc.make(WS_METHODS.agentdBackupCreate, {
  payload: AgentdBackupCreateInput,
  success: AgentdBackupCreated,
  error: AgentdRpcError,
});

const WsAgentdCloudSetupRpc = Rpc.make(WS_METHODS.agentdCloudSetup, {
  payload: AgentdCloudSetupInput,
  success: AgentdCloudSetup,
  error: AgentdRpcError,
});

const WsAgentdCloudGitHubCheckRpc = Rpc.make(WS_METHODS.agentdCloudGitHubCheck, {
  payload: AgentdCloudGitHubCheckInput,
  success: AgentdCloudGitHubCheck,
  error: AgentdRpcError,
});

const WsAgentdCloudGitHubConnectRpc = Rpc.make(WS_METHODS.agentdCloudGitHubConnect, {
  payload: Schema.Struct({}),
  success: AgentdCloudGitHubConnect,
  error: AgentdRpcError,
});

const WsAgentdCloudGitHubWaitRpc = Rpc.make(WS_METHODS.agentdCloudGitHubWait, {
  payload: AgentdCloudGitHubConnectInput,
  success: AgentdCloudGitHubConnectResult,
  error: AgentdRpcError,
});

const WsAgentdCloudReposRpc = Rpc.make(WS_METHODS.agentdCloudRepos, {
  payload: AgentdCloudReposInput,
  success: AgentdCloudRepos,
  error: AgentdRpcError,
});

// Null when Engine has no estimate: an older Engine, too few recent jobs, or no answer.
const WsAgentdCloudEstimateRpc = Rpc.make(WS_METHODS.agentdCloudEstimate, {
  payload: AgentdCloudEstimateInput,
  success: Schema.NullOr(AgentdCloudEstimate),
  error: AgentdRpcError,
});

const WsAgentdWorkspacesRpc = Rpc.make(WS_METHODS.agentdWorkspaces, {
  payload: Schema.Struct({}),
  success: AgentdWorkspaces,
  error: AgentdRpcError,
});

// The tasks of each workspace this computer can reach, from Engine's record of what each last said.
const WsAgentdWorkspaceTasksRpc = Rpc.make(WS_METHODS.agentdWorkspaceTasks, {
  payload: Schema.Struct({}),
  success: Schema.Array(AgentdWorkspaceTasks),
  error: AgentdRpcError,
});

// One workspace task's details; Engine reads inside only when its record is due, never waking it.
const WsAgentdWorkspaceTaskRpc = Rpc.make(WS_METHODS.agentdWorkspaceTask, {
  payload: AgentdWorkspaceTaskInput,
  success: AgentdWorkspaceTask,
  error: AgentdRpcError,
});

const WsAgentdWorkspaceDefaultsRpc = Rpc.make(WS_METHODS.agentdWorkspaceDefaults, {
  payload: Schema.Struct({}),
  success: AgentdWorkspaceDefaults,
  error: AgentdRpcError,
});

const WsAgentdWorkspaceGatewayKeyRpc = Rpc.make(WS_METHODS.agentdWorkspaceGatewayKey, {
  payload: AgentdWorkspaceGatewayKeyInput,
  success: AgentdWorkspaceGatewayKey,
  error: AgentdRpcError,
});

const WsAgentdWorkspaceActionRpc = Rpc.make(WS_METHODS.agentdWorkspaceAction, {
  payload: AgentdWorkspaceActionInput,
  success: AgentdWorkspaceActionResult,
  error: AgentdRpcError,
});

const WsAgentdWorkspaceAgentAccessRpc = Rpc.make(WS_METHODS.agentdWorkspaceAgentAccess, {
  payload: AgentdWorkspaceAgentAccessInput,
  success: AgentdWorkspaceAgentAccess,
  error: AgentdRpcError,
});

const WsAgentdWorkspaceAgentAccessDisclosureRpc = Rpc.make(
  WS_METHODS.agentdWorkspaceAgentAccessDisclosure,
  {
    payload: AgentdWorkspaceAgentAccessDisclosureInput,
    success: AgentdWorkspaceAgentAccessDisclosure,
    error: AgentdRpcError,
  },
);

const WsAgentdWorkspaceSessionRpc = Rpc.make(WS_METHODS.agentdWorkspaceSession, {
  payload: AgentdWorkspaceSessionInput,
  success: AgentdWorkspaceSession,
  error: AgentdRpcError,
});

const WsAgentdWorkspacePortsRpc = Rpc.make(WS_METHODS.agentdWorkspacePorts, {
  payload: AgentdWorkspacePortsInput,
  success: AgentdWorkspacePorts,
  error: AgentdRpcError,
});

const WsAgentdWorkspaceMachineRpc = Rpc.make(WS_METHODS.agentdWorkspaceMachine, {
  payload: AgentdWorkspaceMachineInput,
  success: AgentdWorkspaceMachine,
  error: AgentdRpcError,
});

const WsAgentdWorkspaceCredentialRpc = Rpc.make(WS_METHODS.agentdWorkspaceCredential, {
  payload: AgentdWorkspaceCredentialInput,
  success: AgentdWorkspaceCredential,
  error: AgentdRpcError,
});

// Engine's schedules, file and Engine-kept, as `schedule list` gives them each time.
const WsAgentdSchedulesRpc = Rpc.make(WS_METHODS.agentdSchedules, {
  payload: Schema.Struct({}),
  success: AgentdSchedules,
  error: AgentdRpcError,
});

const WsAgentdScheduleActionRpc = Rpc.make(WS_METHODS.agentdScheduleAction, {
  payload: AgentdScheduleActionInput,
  success: AgentdScheduleActionResult,
  error: AgentdRpcError,
});

const WsAgentdCloudConfigureRpc = Rpc.make(WS_METHODS.agentdCloudConfigure, {
  payload: AgentdCloudConfigureInput,
  success: AgentdCloudConfigured,
  error: AgentdRpcError,
});

const WsAgentdCloudPlanSetupRpc = Rpc.make(WS_METHODS.agentdCloudPlanSetup, {
  payload: AgentdCloudPlanSetupInput,
  success: AgentdCloudPlanSetupResult,
  error: AgentdRpcError,
});

const WsAgentdCloudKeyFileRpc = Rpc.make(WS_METHODS.agentdCloudKeyFile, {
  payload: AgentdCloudKeyFileInput,
  success: AgentdCloudKeyFileCheck,
  error: AgentdRpcError,
});

const WsAgentdCloudKeyFileFixRpc = Rpc.make(WS_METHODS.agentdCloudKeyFileFix, {
  payload: AgentdCloudKeyFileInput,
  success: AgentdCloudKeyFileCheck,
  error: AgentdRpcError,
});

const WsAgentdRepairServicesRpc = Rpc.make(WS_METHODS.agentdRepairServices, {
  payload: AgentdServicesRepairInput,
  success: AgentdServicesRepairResult,
  error: AgentdRpcError,
});

const WsAgentdCloudReviewRpc = Rpc.make(WS_METHODS.agentdCloudReview, {
  payload: AgentdCloudReviewInput,
  success: AgentdCloudReview,
  error: AgentdRpcError,
});

const WsAgentdTaskDefaultsRpc = Rpc.make(WS_METHODS.agentdTaskDefaults, {
  payload: AgentdTaskDefaultsInput,
  success: AgentdTaskDefaults,
  error: AgentdRpcError,
});

const WsAgentdFolderGitRpc = Rpc.make(WS_METHODS.agentdFolderGit, {
  payload: AgentdFolderGitInput,
  success: AgentdFolderGit,
  error: AgentdRpcError,
});

const WsAgentdGitIdentityRpc = Rpc.make(WS_METHODS.agentdGitIdentity, {
  payload: AgentdGitIdentityInput,
  success: AgentdGitIdentity,
  error: AgentdRpcError,
});

const WsAgentdCheckProgramRpc = Rpc.make(WS_METHODS.agentdCheckProgram, {
  payload: AgentdCheckProgramInput,
  success: AgentdCheckProgram,
  error: AgentdRpcError,
});

const WsAgentdSetGitIdentityRpc = Rpc.make(WS_METHODS.agentdSetGitIdentity, {
  payload: AgentdSetGitIdentityInput,
  success: Schema.Struct({}),
  error: AgentdRpcError,
});

const WsAgentdSelfcheckRpc = Rpc.make(WS_METHODS.agentdSelfcheck, {
  payload: Schema.Struct({}),
  success: AgentdSelfcheck,
  error: AgentdRpcError,
});

const WsAgentdSelfcheckSendRpc = Rpc.make(WS_METHODS.agentdSelfcheckSend, {
  payload: AgentdSelfcheckSendInput,
  success: AgentdSelfcheckSent,
  error: AgentdRpcError,
});

const WsAgentdTaskOthersRpc = Rpc.make(WS_METHODS.agentdTaskOthers, {
  payload: AgentdTaskOthersInput,
  success: Schema.Array(AgentdTaskOther),
  error: AgentdRpcError,
});

const WsAgentdSubscribeTeamNodeRpc = Rpc.make(WS_METHODS.agentdSubscribeTeamNode, {
  payload: Schema.Struct({}),
  success: AgentdTeamNodeStatus,
  error: AgentdRpcError,
  stream: true,
});

const WsAgentdSetTeamNodeRpc = Rpc.make(WS_METHODS.agentdSetTeamNode, {
  payload: AgentdTeamNodeInput,
  success: AgentdTeamNodeStatus,
  error: AgentdRpcError,
});

const WsAgentdTeamNodeForegroundRpc = Rpc.make(WS_METHODS.agentdTeamNodeForeground, {
  payload: Schema.Struct({}),
  success: Schema.Struct({}),
  error: AgentdRpcError,
});

const WsAgentdEulaRpc = Rpc.make(WS_METHODS.agentdEula, {
  payload: Schema.Struct({}),
  success: AgentdEula,
  error: AgentdRpcError,
});

const WsAgentdAcceptEulaRpc = Rpc.make(WS_METHODS.agentdAcceptEula, {
  payload: AgentdAcceptEulaInput,
  success: Schema.Void,
  error: AgentdRpcError,
});

const WsAgentdWorkerGatewayRpc = Rpc.make(WS_METHODS.agentdWorkerGateway, {
  payload: Schema.Struct({}),
  success: AgentdWorkerGateway,
  error: AgentdRpcError,
});

const WsAgentdSetWorkerGatewayRpc = Rpc.make(WS_METHODS.agentdSetWorkerGateway, {
  payload: AgentdWorkerGatewayInput,
  success: AgentdWorkerGateway,
  error: AgentdRpcError,
});

const WsAgentdWorkerProvidersRpc = Rpc.make(WS_METHODS.agentdWorkerProviders, {
  payload: Schema.Struct({}),
  success: AgentdWorkerProviders,
  error: AgentdRpcError,
});

const WsAgentdWorkerProviderActionRpc = Rpc.make(WS_METHODS.agentdWorkerProviderAction, {
  payload: AgentdWorkerProviderInput,
  success: AgentdWorkerProviders,
  error: AgentdRpcError,
});

const WsAgentdSetupStartRpc = Rpc.make(WS_METHODS.agentdSetupStart, {
  payload: AgentdSetupStartInput,
  success: AgentdSetupState,
  error: AgentdRpcError,
});

const WsAgentdSubscribeSetupRpc = Rpc.make(WS_METHODS.agentdSubscribeSetup, {
  payload: Schema.Struct({}),
  success: AgentdSetupState,
  error: AgentdRpcError,
  stream: true,
});

const WsAgentdPermissionModeRpc = Rpc.make(WS_METHODS.agentdPermissionMode, {
  payload: Schema.Struct({}),
  success: AgentdPermissionModeState,
  error: AgentdRpcError,
});

// Only ever to guarded: raising is an owner's at their own terminal.
const WsAgentdLowerPermissionModeRpc = Rpc.make(WS_METHODS.agentdLowerPermissionMode, {
  payload: Schema.Struct({}),
  success: AgentdPermissionModeState,
  error: AgentdRpcError,
});

const WsAgentdSetMaxWorkersRpc = Rpc.make(WS_METHODS.agentdSetMaxWorkers, {
  payload: AgentdSetMaxWorkersInput,
  success: Schema.Void,
  error: AgentdRpcError,
});

const AgentdSkillsRpcError = Schema.Union([AgentdSkillError, EnvironmentAuthorizationError]);

const WsAgentdSkillsListRpc = Rpc.make(WS_METHODS.agentdSkillsList, {
  payload: Schema.Struct({}),
  success: AgentdSkills,
  error: AgentdSkillsRpcError,
});

const WsAgentdSkillsInstallRpc = Rpc.make(WS_METHODS.agentdSkillsInstall, {
  payload: AgentdSkillInstallInput,
  success: AgentdSkills,
  error: AgentdSkillsRpcError,
});

const WsAgentdSkillsRemoveRpc = Rpc.make(WS_METHODS.agentdSkillsRemove, {
  payload: AgentdSkillInput,
  success: AgentdSkills,
  error: AgentdSkillsRpcError,
});

const AgentdPluginsRpcError = Schema.Union([AgentdPluginError, EnvironmentAuthorizationError]);

const WsAgentdPluginsListRpc = Rpc.make(WS_METHODS.agentdPluginsList, {
  payload: AgentdPluginsListInput,
  success: AgentdPlugins,
  error: AgentdPluginsRpcError,
});

const WsAgentdPluginsRefreshRpc = Rpc.make(WS_METHODS.agentdPluginsRefresh, {
  payload: AgentdPluginsListInput,
  success: AgentdPlugins,
  error: AgentdPluginsRpcError,
});

const WsAgentdPluginsInstallRpc = Rpc.make(WS_METHODS.agentdPluginsInstall, {
  payload: AgentdPluginInput,
  success: AgentdPlugins,
  error: AgentdPluginsRpcError,
});

const WsAgentdPluginsRemoveRpc = Rpc.make(WS_METHODS.agentdPluginsRemove, {
  payload: AgentdPluginRemoveInput,
  success: AgentdPlugins,
  error: AgentdPluginsRpcError,
});

const WsAgentdPluginsSetEnabledRpc = Rpc.make(WS_METHODS.agentdPluginsSetEnabled, {
  payload: AgentdPluginEnableInput,
  success: AgentdPlugins,
  error: AgentdPluginsRpcError,
});

/** Starts the plugin's setup on the server and returns at once; the listing shows its progress. */
const WsAgentdPluginsSetupRpc = Rpc.make(WS_METHODS.agentdPluginsSetup, {
  payload: AgentdPluginInput,
  success: AgentdPlugins,
  error: AgentdPluginsRpcError,
});

/** Saves a plugin's settings; secret values go to the server's secret store, never to settings. */
const AgentdCustomizeRpcError = Schema.Union([AgentdCustomizeError, EnvironmentAuthorizationError]);

const WsAgentdCustomizeConnectorsListRpc = Rpc.make(WS_METHODS.agentdCustomizeConnectorsList, {
  payload: AgentdConnectorsListInput,
  success: AgentdConnectors,
  error: AgentdCustomizeRpcError,
});

/** Writes the agent's own configuration; returns the listing for the same project. */
const WsAgentdCustomizeConnectorSetEnabledRpc = Rpc.make(
  WS_METHODS.agentdCustomizeConnectorSetEnabled,
  {
    payload: AgentdConnectorSetEnabledInput,
    success: AgentdConnectors,
    error: AgentdCustomizeRpcError,
  },
);

const WsAgentdCustomizeConnectorAddRpc = Rpc.make(WS_METHODS.agentdCustomizeConnectorAdd, {
  payload: AgentdConnectorAddInput,
  success: AgentdConnectors,
  error: AgentdCustomizeRpcError,
});

const WsAgentdCustomizeConnectorRemoveRpc = Rpc.make(WS_METHODS.agentdCustomizeConnectorRemove, {
  payload: AgentdConnectorRef,
  success: AgentdConnectors,
  error: AgentdCustomizeRpcError,
});

/** Whether a URL signs in with the service, before it is added. */
const WsAgentdCustomizeConnectorProbeRpc = Rpc.make(WS_METHODS.agentdCustomizeConnectorProbe, {
  payload: AgentdConnectorProbeInput,
  success: AgentdConnectorProbe,
  error: AgentdCustomizeRpcError,
});

const WsAgentdCustomizeConnectorConnectStartRpc = Rpc.make(
  WS_METHODS.agentdCustomizeConnectorConnectStart,
  {
    payload: AgentdConnectorConnectInput,
    success: AgentdConnectorConnectStarted,
    error: AgentdCustomizeRpcError,
  },
);

const WsAgentdCustomizeConnectorConnectCompleteRpc = Rpc.make(
  WS_METHODS.agentdCustomizeConnectorConnectComplete,
  {
    payload: AgentdConnectorConnectCompleteInput,
    success: AgentdConnectors,
    error: AgentdCustomizeRpcError,
  },
);

const WsAgentdCustomizeConnectorDisconnectRpc = Rpc.make(
  WS_METHODS.agentdCustomizeConnectorDisconnect,
  {
    payload: AgentdConnectorConnectInput,
    success: AgentdConnectors,
    error: AgentdCustomizeRpcError,
  },
);

const AgentdHostedKnowledgeRpcError = Schema.Union([
  AgentdHostedKnowledgeError,
  EnvironmentAuthorizationError,
]);

const WsAgentdHostedKnowledgeStatusRpc = Rpc.make(WS_METHODS.agentdHostedKnowledgeStatus, {
  payload: Schema.Struct({}),
  success: AgentdHostedKnowledgeStatus,
  error: AgentdHostedKnowledgeRpcError,
});

/** A dry run: counts what would be uploaded; nothing is written or sent. */
const WsAgentdHostedKnowledgePreviewRpc = Rpc.make(WS_METHODS.agentdHostedKnowledgePreview, {
  payload: AgentdHostedKnowledgePreviewInput,
  success: AgentdHostedKnowledgePreview,
  error: AgentdHostedKnowledgeRpcError,
});

/** Only after the person confirmed the preview: uploads the ledger. */
const WsAgentdHostedKnowledgeConnectRpc = Rpc.make(WS_METHODS.agentdHostedKnowledgeConnect, {
  payload: AgentdHostedKnowledgeConnectInput,
  success: AgentdHostedKnowledgeConnected,
  error: AgentdHostedKnowledgeRpcError,
});

const WsAgentdHostedKnowledgeDisconnectRpc = Rpc.make(WS_METHODS.agentdHostedKnowledgeDisconnect, {
  payload: AgentdHostedKnowledgeDisconnectInput,
  success: AgentdHostedKnowledgeDisconnected,
  error: AgentdHostedKnowledgeRpcError,
});

const AgentdFolderSyncRpcError = Schema.Union([
  AgentdFolderSyncError,
  EnvironmentAuthorizationError,
]);

/** Whether a project's folder can be copied to a workspace, and what would go. */
const WsAgentdFolderSyncCheckRpc = Rpc.make(WS_METHODS.agentdFolderSyncCheck, {
  payload: AgentdFolderSyncCheckInput,
  success: AgentdFolderSyncCheck,
  error: AgentdFolderSyncRpcError,
});

/** Only after the person agreed: copies the folder, or finds the copy it has. */
const WsAgentdFolderSyncStartRpc = Rpc.make(WS_METHODS.agentdFolderSyncStart, {
  payload: AgentdFolderSyncStartInput,
  success: AgentdFolderSyncStarted,
  error: AgentdFolderSyncRpcError,
});

const WsAgentdFolderSyncBringUpToDateRpc = Rpc.make(WS_METHODS.agentdFolderSyncBringUpToDate, {
  payload: AgentdFolderSyncFolderInput,
  success: AgentdFolderSyncBroughtUpToDate,
  error: AgentdFolderSyncRpcError,
});

const WsAgentdSubscribeFolderSyncRpc = Rpc.make(WS_METHODS.agentdSubscribeFolderSync, {
  payload: Schema.Struct({}),
  success: AgentdFolderSyncEvent,
  error: AgentdFolderSyncRpcError,
  stream: true,
});

const WsAgentdFolderSyncUndoRpc = Rpc.make(WS_METHODS.agentdFolderSyncUndo, {
  payload: AgentdFolderSyncUndoInput,
  success: AgentdFolderSyncUndone,
  error: AgentdFolderSyncRpcError,
});

const WsAgentdFolderSyncAnswerDeletionRpc = Rpc.make(WS_METHODS.agentdFolderSyncAnswerDeletion, {
  payload: AgentdFolderSyncAnswerDeletionInput,
  success: AgentdFolderSyncDeletionAnswered,
  error: AgentdFolderSyncRpcError,
});

/** Ends the sync. The folder here and the copy there both stay as they are. */
const WsAgentdFolderSyncForgetRpc = Rpc.make(WS_METHODS.agentdFolderSyncForget, {
  payload: AgentdFolderSyncFolderInput,
  success: Schema.Struct({}),
  error: AgentdFolderSyncRpcError,
});

/** Only a SKILL.md the provider's skill list named can be read. */
const WsAgentdCustomizeSkillReadRpc = Rpc.make(WS_METHODS.agentdCustomizeSkillRead, {
  payload: AgentdSkillRef,
  success: AgentdSkillDetail,
  error: AgentdCustomizeRpcError,
});

/** Writes the agent's own skill switch and refreshes that provider's skill list. */
const WsAgentdCustomizeSkillSetEnabledRpc = Rpc.make(WS_METHODS.agentdCustomizeSkillSetEnabled, {
  payload: AgentdSkillSetEnabledInput,
  success: AgentdSkillDetail,
  error: AgentdCustomizeRpcError,
});

const WsAgentdPluginsSetSettingsRpc = Rpc.make(WS_METHODS.agentdPluginsSetSettings, {
  payload: AgentdPluginSettingsInput,
  success: AgentdPlugins,
  error: AgentdPluginsRpcError,
});

/** Adds a GitHub catalogue, or replaces its token; refused when its catalog.json cannot be read. */
const WsAgentdPluginsAddSourceRpc = Rpc.make(WS_METHODS.agentdPluginsAddSource, {
  payload: AgentdPluginSourceInput,
  success: AgentdPlugins,
  error: AgentdPluginsRpcError,
});

/** Drops a catalogue a person added and its token; its installed plugins stay until removed. */
const WsAgentdPluginsRemoveSourceRpc = Rpc.make(WS_METHODS.agentdPluginsRemoveSource, {
  payload: AgentdPluginSourceRemoveInput,
  success: AgentdPlugins,
  error: AgentdPluginsRpcError,
});

const WsAgentdPluginsSetDeveloperModeRpc = Rpc.make(WS_METHODS.agentdPluginsSetDeveloperMode, {
  payload: AgentdPluginDeveloperModeInput,
  success: AgentdPlugins,
  error: AgentdPluginsRpcError,
});

/** Developer mode: a local folder as a plugin, after the same manifest check as an install. */
const WsAgentdPluginsAddLocalRpc = Rpc.make(WS_METHODS.agentdPluginsAddLocal, {
  payload: AgentdPluginLocalInput,
  success: AgentdPlugins,
  error: AgentdPluginsRpcError,
});

const WsAgentdBeforeSendReviewRpc = Rpc.make(WS_METHODS.agentdBeforeSendReview, {
  payload: AgentdBeforeSendReviewInput,
  success: Schema.NullOr(AgentdBeforeSendReview),
  error: EnvironmentAuthorizationError,
});

const WsAgentdBeforeSendConfirmRpc = Rpc.make(WS_METHODS.agentdBeforeSendConfirm, {
  payload: AgentdBeforeSendConfirmInput,
  success: Schema.Struct({}),
  error: Schema.Union([AgentdBeforeSendError, EnvironmentAuthorizationError]),
});

const WsAgentdBeforeSendDiscardRpc = Rpc.make(WS_METHODS.agentdBeforeSendDiscard, {
  payload: AgentdBeforeSendDiscardInput,
  success: Schema.Struct({}),
  error: EnvironmentAuthorizationError,
});

const WsAgentdPlaceholdersRpc = Rpc.make(WS_METHODS.agentdPlaceholders, {
  payload: AgentdPlaceholdersInput,
  success: AgentdPlaceholderMap,
  error: EnvironmentAuthorizationError,
});

const LibraosGatewayRpcError = Schema.Union([LibraosGatewayError, EnvironmentAuthorizationError]);

const RelayHostRpcError = Schema.Union([RelayHostError, EnvironmentAuthorizationError]);

const WsRelayHostStatusRpc = Rpc.make(WS_METHODS.relayHostStatus, {
  payload: Schema.Struct({}),
  success: RelayHostStatus,
  error: RelayHostRpcError,
});

const WsRelayHostRevokeDeviceRpc = Rpc.make(WS_METHODS.relayHostRevokeDevice, {
  payload: RelayHostRevokeInput,
  success: RelayHostRevokeResult,
  error: RelayHostRpcError,
});

const WsRelayHostDisconnectRpc = Rpc.make(WS_METHODS.relayHostDisconnect, {
  payload: Schema.Struct({}),
  success: RelayHostStatus,
  error: RelayHostRpcError,
});

const WsRelayHostSetOffRpc = Rpc.make(WS_METHODS.relayHostSetOff, {
  payload: RelayHostSetOffInput,
  success: RelayHostStatus,
  error: RelayHostRpcError,
});

const WsRelayHostSetRequireApprovalRpc = Rpc.make(WS_METHODS.relayHostSetRequireApproval, {
  payload: RelayHostSetRequireApprovalInput,
  success: RelayHostStatus,
  error: RelayHostRpcError,
});

const WsRelayHostApproveRpc = Rpc.make(WS_METHODS.relayHostApprove, {
  payload: RelayHostApproveInput,
  success: RelayHostStatus,
  error: RelayHostRpcError,
});

const WsLibraosGatewayStatusRpc = Rpc.make(WS_METHODS.libraosGatewayStatus, {
  payload: Schema.Struct({}),
  success: LibraosGatewayStatus,
  error: LibraosGatewayRpcError,
});

const WsLibraosGatewayConnectRpc = Rpc.make(WS_METHODS.libraosGatewayConnect, {
  payload: LibraosGatewayConnectInput,
  success: LibraosGatewayStatus,
  error: LibraosGatewayRpcError,
});

const WsLibraosGatewayDisconnectRpc = Rpc.make(WS_METHODS.libraosGatewayDisconnect, {
  payload: Schema.Struct({}),
  success: LibraosGatewayStatus,
  error: LibraosGatewayRpcError,
});

const CustomGatewayRpcError = Schema.Union([CustomGatewayError, EnvironmentAuthorizationError]);

const WsCustomGatewayListRpc = Rpc.make(WS_METHODS.customGatewayList, {
  payload: Schema.Struct({}),
  success: CustomGatewayList,
  error: CustomGatewayRpcError,
});

const WsCustomGatewayAddRpc = Rpc.make(WS_METHODS.customGatewayAdd, {
  payload: CustomGatewaySaveInput,
  success: CustomGatewayAddResult,
  error: CustomGatewayRpcError,
});

const WsCustomGatewayRenameRpc = Rpc.make(WS_METHODS.customGatewayRename, {
  payload: CustomGatewayRenameInput,
  success: CustomGatewayList,
  error: CustomGatewayRpcError,
});

const WsCustomGatewaySetHiddenModelsRpc = Rpc.make(WS_METHODS.customGatewaySetHiddenModels, {
  payload: CustomGatewayHiddenModelsInput,
  success: CustomGatewayList,
  error: CustomGatewayRpcError,
});

const WsCustomGatewayRemoveRpc = Rpc.make(WS_METHODS.customGatewayRemove, {
  payload: CustomGatewayIdInput,
  success: CustomGatewayList,
  error: CustomGatewayRpcError,
});

const WsCustomGatewayRefreshModelsRpc = Rpc.make(WS_METHODS.customGatewayRefreshModels, {
  payload: CustomGatewayIdInput,
  success: CustomGatewayList,
  error: CustomGatewayRpcError,
});

const WsLibraosGatewaySignInStartRpc = Rpc.make(WS_METHODS.libraosGatewaySignInStart, {
  payload: LibraosGatewaySignInStartInput,
  success: LibraosGatewaySignIn,
  error: LibraosGatewayRpcError,
});

// Answers when the waiting sign-in ends: the status after it, or why it ended.
const WsLibraosGatewaySignInWaitRpc = Rpc.make(WS_METHODS.libraosGatewaySignInWait, {
  payload: Schema.Struct({}),
  success: LibraosGatewayStatus,
  error: LibraosGatewayRpcError,
});

const WsLibraosGatewaySignInCancelRpc = Rpc.make(WS_METHODS.libraosGatewaySignInCancel, {
  payload: Schema.Struct({}),
  success: LibraosGatewayStatus,
  error: LibraosGatewayRpcError,
});

// Null while no key is connected or Console has no balance to give (an older Console answers 404).
const WsLibraosGatewayCreditsRpc = Rpc.make(WS_METHODS.libraosGatewayCredits, {
  payload: Schema.Struct({}),
  success: Schema.NullOr(LibraosGatewayCredits),
  error: LibraosGatewayRpcError,
});

const WsLibraosGatewayCheckoutRpc = Rpc.make(WS_METHODS.libraosGatewayCheckout, {
  payload: LibraosGatewayCheckoutInput,
  success: LibraosGatewayCheckout,
  error: LibraosGatewayRpcError,
});

// Null while no key is connected or Console sells no plans (an older Console answers 404).
const WsLibraosGatewayPlansRpc = Rpc.make(WS_METHODS.libraosGatewayPlans, {
  payload: Schema.Struct({}),
  success: Schema.NullOr(LibraosGatewayPlans),
  error: LibraosGatewayRpcError,
});

const WsLibraosGatewayPlanCheckoutRpc = Rpc.make(WS_METHODS.libraosGatewayPlanCheckout, {
  payload: LibraosGatewayPlanCheckoutInput,
  success: LibraosGatewayCheckout,
  error: LibraosGatewayRpcError,
});

// The account's "Run tasks on" in Console; only the account's owner may change it.
const WsLibraosGatewaySetCloudRouteRpc = Rpc.make(WS_METHODS.libraosGatewaySetCloudRoute, {
  payload: LibraosCloudRouteInput,
  success: Schema.Struct({}),
  error: LibraosGatewayRpcError,
});

// The account's "Use credits after the plan limit" in Console; only the account's owner may change it.
const WsLibraosGatewaySetPlanOverageRpc = Rpc.make(WS_METHODS.libraosGatewaySetPlanOverage, {
  payload: LibraosPlanOverageInput,
  success: LibraosPlanOverageResult,
  error: LibraosGatewayRpcError,
});

// Null while no key is connected or Console has no resets yet (an older Console answers 404).
const WsLibraosGatewayPlanResetsRpc = Rpc.make(WS_METHODS.libraosGatewayPlanResets, {
  payload: Schema.Struct({}),
  success: Schema.NullOr(LibraosPlanResets),
  error: LibraosGatewayRpcError,
});

// Each person's use of the Team plan, for its owner. Null while no key is connected, for a team
// member's key (the team's use is the owner's to see), or from a Console without it (404).
const WsLibraosGatewayTeamUsageRpc = Rpc.make(WS_METHODS.libraosGatewayTeamUsage, {
  payload: Schema.Struct({}),
  success: Schema.NullOr(LibraosTeamUsage),
  error: LibraosGatewayRpcError,
});

// Restores the plan's 5-hour and/or weekly limit; only the plan's owner may use a reset.
const WsLibraosGatewayUsePlanResetRpc = Rpc.make(WS_METHODS.libraosGatewayUsePlanReset, {
  payload: LibraosPlanResetUseInput,
  success: LibraosPlanResetUseResult,
  error: LibraosGatewayRpcError,
});

// The person's accounts and Teams (libraos/cloud#864). Null while no key is connected, or from a
// Console without them (404/405), which leaves the app as it was.
const WsLibraosGatewayTeamAccountsRpc = Rpc.make(WS_METHODS.libraosGatewayTeamAccounts, {
  payload: Schema.Struct({}),
  success: Schema.NullOr(LibraosTeamAccounts),
  error: LibraosGatewayRpcError,
});

const WsLibraosGatewayTeamsSummaryRpc = Rpc.make(WS_METHODS.libraosGatewayTeamsSummary, {
  payload: Schema.Struct({}),
  success: Schema.NullOr(LibraosTeamsSummary),
  error: LibraosGatewayRpcError,
});

// The connected key's account as its owner or a Viewer sees it; null for a Member (owner_only).
const WsLibraosGatewayTeamRpc = Rpc.make(WS_METHODS.libraosGatewayTeam, {
  payload: Schema.Struct({}),
  success: Schema.NullOr(LibraosTeam),
  error: LibraosGatewayRpcError,
});

const WsLibraosGatewayTeamInviteRpc = Rpc.make(WS_METHODS.libraosGatewayTeamInvite, {
  payload: LibraosTeamInviteInput,
  success: LibraosTeamInviteResult,
  error: LibraosGatewayRpcError,
});

const WsLibraosGatewayTeamRevokeInviteRpc = Rpc.make(WS_METHODS.libraosGatewayTeamRevokeInvite, {
  payload: LibraosTeamIdInput,
  success: Schema.Struct({}),
  error: LibraosGatewayRpcError,
});

const WsLibraosGatewayTeamRemoveMemberRpc = Rpc.make(WS_METHODS.libraosGatewayTeamRemoveMember, {
  payload: LibraosTeamIdInput,
  success: Schema.Struct({}),
  error: LibraosGatewayRpcError,
});

const WsLibraosGatewayTeamSetMemberLimitRpc = Rpc.make(
  WS_METHODS.libraosGatewayTeamSetMemberLimit,
  {
    payload: LibraosTeamMemberLimitInput,
    success: LibraosTeamMemberLimitResult,
    error: LibraosGatewayRpcError,
  },
);

const WsLibraosGatewayTeamSetBillingOnlyRpc = Rpc.make(
  WS_METHODS.libraosGatewayTeamSetBillingOnly,
  {
    payload: LibraosTeamBillingOnlyInput,
    success: LibraosTeamBillingOnlyResult,
    error: LibraosGatewayRpcError,
  },
);

const WsLibraosGatewayTeamSetInviteByLinkRpc = Rpc.make(
  WS_METHODS.libraosGatewayTeamSetInviteByLink,
  {
    payload: LibraosTeamInviteByLinkInput,
    success: LibraosTeamInviteByLinkResult,
    error: LibraosGatewayRpcError,
  },
);

// Replaces the connected key with one for the chosen account; Console revokes the old one.
const WsLibraosGatewaySwitchTeamRpc = Rpc.make(WS_METHODS.libraosGatewaySwitchTeam, {
  payload: LibraosTeamSwitchInput,
  success: LibraosTeamSwitchResult,
  error: LibraosGatewayRpcError,
});

const WsLibraosGatewayNewTeamRpc = Rpc.make(WS_METHODS.libraosGatewayNewTeam, {
  payload: LibraosNewTeamInput,
  success: LibraosNewTeam,
  error: LibraosGatewayRpcError,
});

export class RpcScopeAuthorization extends RpcMiddleware.Service<RpcScopeAuthorization>()(
  "t3/contracts/RpcScopeAuthorization",
  { error: EnvironmentAuthorizationError },
) {}

export const WsRpcGroup = RpcGroup.make(
  WsIssuesListRpc,
  WsIssuesSummariesRpc,
  WsIssuesDetailRpc,
  WsIssuesCommentsRpc,
  WsIssuesTemplatesRpc,
  WsIssuesCandidatesRpc,
  WsIssuesLinkedThreadsRpc,
  WsIssuesCreateRpc,
  WsIssuesCommentRpc,
  WsIssuesUpdateRpc,
  WsIssuesSetStateRpc,
  WsIssuesReactRpc,
  WsIssueTrackersListRpc,
  WsIssueTrackersConnectRpc,
  WsIssueTrackersBindProjectRpc,
  WsGuestShareCreateRpc,
  WsServerProbeRpc,
  WsServerGetConfigRpc,
  WsServerRefreshProvidersRpc,
  WsToolsListRpc,
  WsToolsAgentMcpServersRpc,
  WsServerUpdateProviderRpc,
  WsProviderConsumeResetCreditRpc,
  WsProviderAuthStartRpc,
  WsProviderAuthCompleteRpc,
  WsChatGptReconnectProfileRpc,
  WsChatGptImportProfileRpc,
  WsChatGptHandoffSubscribeRpc,
  WsProviderAuthRespondRpc,
  WsProviderAuthCancelRpc,
  WsProviderAuthRemoveMethodRpc,
  WsProviderAuthLogoutRpc,
  WsProviderAuthSubscribeRpc,
  WsProviderInstallStartRpc,
  WsProviderInstallCancelRpc,
  WsProviderInstallSubscribeRpc,
  WsProviderInstallRemoveRpc,
  WsServerUpdateServerRpc,
  WsServerGetNpmReleaseRpc,
  WsServerUpdateServerWithProgressRpc,
  WsServerCommitDesktopUpdateRpc,
  WsServerUpsertKeybindingRpc,
  WsServerRemoveKeybindingRpc,
  WsServerRunStorageCleanupRpc,
  WsServerGetStorageCleanupReportRpc,
  WsServerGetDatabaseStorageRpc,
  WsServerGetSettingsRpc,
  WsServerReclaimDatabaseSpaceRpc,
  WsServerUpdateSettingsRpc,
  WsPeerLinksListRpc,
  WsPeerLinksNamesRpc,
  WsThreadHandoffOptionsRpc,
  WsThreadHandoffStaysRpc,
  WsThreadHandoffStartRpc,
  WsThreadHandoffCancelRpc,
  WsThreadHandoffAdoptRpc,
  WsPeerLinksLinkRpc,
  WsPeerLinksUnlinkRpc,
  WsPeerLinksAnswerRequestRpc,
  WsPeerLinksSubscribeThreadRpc,
  WsPeerLinksThreadHistoryPageRpc,
  WsPeerLinksThreadItemRpc,
  WsPeerLinksPairClientRpc,
  WsPeerLinksPairLinkRpc,
  WsServerDiscoverSourceControlRpc,
  WsServerCheckSecretSourceRpc,
  WsServerSearchAcpRegistryRpc,
  WsServerPrepareAcpRegistryAgentRpc,
  WsServerUninstallAcpRegistryManagedBinaryRpc,
  WsServerAcceptAcpRegistryUrlAuthRpc,
  WsServerListAcpRegistrySessionsRpc,
  WsServerImportAcpRegistrySessionRpc,
  WsServerDeleteAcpRegistrySessionRpc,
  WsServerListAcpRegistryProvidersRpc,
  WsServerGetProviderRuntimeModeLimitsRpc,
  WsServerSetAcpRegistryProviderRpc,
  WsServerDisableAcpRegistryProviderRpc,
  WsServerLogoutAcpRegistryRpc,
  WsServerGetTraceDiagnosticsRpc,
  WsServerGetProcessDiagnosticsRpc,
  WsServerGetHostResourcesRpc,
  WsServerGetProcessResourceHistoryRpc,
  WsServerGetResourceTelemetryHistoryRpc,
  WsServerRetryResourceTelemetryRpc,
  WsServerCheckOtlpEndpointRpc,
  WsServerSetTelemetryTierRpc,
  WsServerReportClientErrorRpc,
  WsServerListTextGeneratorModelsRpc,
  WsServerPrepareTriageRpc,
  WsServerGetUsageSummaryRpc,
  WsServerRefreshUsageRatesRpc,
  WsServerGetWrappedHistoryRpc,
  WsServerSignalProcessRpc,
  WsWorkflowsSubscribeRpc,
  WsWorkflowsCountsRpc,
  WsWorkflowsGetRpc,
  WsWorkflowsAboutRpc,
  WsWorkflowsAnswerRpc,
  WsWorkflowsResumeRpc,
  WsWorkflowsCancelRpc,
  WsWorkflowsGetDefinitionRpc,
  WsWorkflowsSaveDefinitionRpc,
  WsWorkflowsDeleteDefinitionRpc,
  WsScheduledTasksSubscribeRpc,
  WsHomeWidgetsSubscribeRpc,
  WsHomeWidgetsDeleteRpc,
  WsHomeWidgetsApplyEditsRpc,
  WsScheduledTasksUpsertRpc,
  WsScheduledTasksSetEnabledRpc,
  WsScheduledTasksDeleteRpc,
  WsScheduledTasksRunNowRpc,
  WsScheduledTasksRotateWebhookTokenRpc,
  WsSecretsAnswerRequestRpc,
  WsSecretsStorePastedRpc,
  WsAgentFeedbackAnswerRequestRpc,
  WsScheduledTasksListWebhookDeliveriesRpc,
  WsScheduledTasksGetWebhookDeliveryRpc,
  WsServerReportClientActivityRpc,
  WsCloudGetRelayClientStatusRpc,
  WsCloudInstallRelayClientRpc,
  WsPullRequestsListRpc,
  WsPullRequestsListStatsRpc,
  WsPullRequestsFilterOptionsRpc,
  WsPullRequestsSummaryRpc,
  WsPullRequestsRoutingRpc,
  WsPullRequestsRoutingIdentityRpc,
  WsPullRequestsStackRpc,
  WsPullRequestsLinkedThreadsRpc,
  WsPullRequestsDetailRpc,
  WsPullRequestsPreviewRpc,
  WsPullRequestsChecksRpc,
  WsPullRequestsActivityRpc,
  WsPullRequestsArtifactsRpc,
  WsPullRequestsReviewGuideRpc,
  WsPullRequestsGenerateReviewGuideRpc,
  WsPullRequestsThreadCommentsRpc,
  WsPullRequestsDiffFileContentsRpc,
  WsPullRequestsFilesViewedRpc,
  WsPullRequestsChangeBreakdownRpc,
  WsPullRequestsSetFilesViewedRpc,
  WsPullRequestsRunActionRpc,
  WsPullRequestsUpdateRpc,
  WsPullRequestsCommentRpc,
  WsPullRequestsUpdateCommentRpc,
  WsPullRequestsSubmitReviewRpc,
  WsPullRequestsReplyToThreadRpc,
  WsPullRequestsSetThreadResolutionRpc,
  WsPullRequestsSetReactionRpc,
  WsPullRequestsInvalidateRpc,
  WsPullRequestsReportStateRpc,
  WsPullRequestsSubscribeRefreshesRpc,
  WsPullRequestsSubscribeLinkedThreadRefreshesRpc,
  WsPullRequestsReviewerCandidatesRpc,
  WsPullRequestsRequestReviewersRpc,
  WsPullRequestsLabelCandidatesRpc,
  WsPullRequestsSetLabelsRpc,
  WsSourceControlLookupRepositoryRpc,
  WsSourceControlCloneRepositoryRpc,
  WsSourceControlPublishRepositoryRpc,
  WsSourceControlPublishHostRpc,
  WsSourceControlSignInStartRpc,
  WsSourceControlSignInWaitRpc,
  WsSourceControlSignInCancelRpc,
  WsSourceControlAppAccessRpc,
  WsSourceControlStarredRpc,
  WsSourceControlStarRpc,
  WsProjectCloneStartRpc,
  WsProjectCloneCancelRpc,
  WsProjectCloneRetryRpc,
  WsSubscribeProjectClonesRpc,
  WsProjectsListEntriesRpc,
  WsProjectsListIgnoredFilesRpc,
  WsProjectsReadFileRpc,
  WsProjectsSearchContentsRpc,
  WsProjectsSearchEntriesRpc,
  WsProjectsEnsureScratchRpc,
  WsProjectsCreateNewRpc,
  WsProjectsCreateFromThreadRpc,
  WsThreadsMoveWorkspaceRpc,
  WsProjectsWriteFileRpc,
  WsProjectsMutateRpc,
  WsShellOpenInEditorRpc,
  WsFilesystemBrowseRpc,
  WsFilesystemListDrivesRpc,
  WsFilesystemCreateFolderRpc,
  WsWorkspaceListFoldersRpc,
  WsWorkspaceScanFoldersRpc,
  WsWorkspaceTaskFolderRpc,
  WsWorkspaceAddTaskFolderRepositoryRpc,
  WsWorkspaceLayoutCommandsRpc,
  WsWorkspaceApproveLayoutCommandsRpc,
  WsFilesystemGetMetadataRpc,
  WsAgentSessionsScanRpc,
  WsAgentSessionsImportRpc,
  WsAssetsCreateUrlRpc,
  WsAssetsPersistChatAttachmentsRpc,
  WsAttachmentsCreateUploadUrlRpc,
  WsAttachmentsDeleteRpc,
  WsMcpAppsCallToolRpc,
  WsMcpAppsToolInfoRpc,
  WsMcpAppsReadResourceRpc,
  WsMcpAppsUpdateModelContextRpc,
  WsProviderUploadFeedbackRpc,
  WsProviderMcpSignInStartRpc,
  WsProviderMcpSignInCompleteRpc,
  WsMcpGatewayServersRpc,
  WsMcpServerIconsRpc,
  WsMcpGatewaySignInStartRpc,
  WsMcpGatewaySignInCompleteRpc,
  WsMcpGatewaySignOutRpc,
  WsMcpSignInWatchRpc,
  WsSubscribeVcsStatusRpc,
  WsSubscribeVcsBranchRpc,
  WsVcsRefreshBranchRpc,
  WsSubscribeWorktreeSetupRpc,
  WsWorktreeSetupCancelRpc,
  WsVcsPullRpc,
  WsVcsRefreshStatusRpc,
  WsGitRunStackedActionRpc,
  WsGitResolvePullRequestRpc,
  WsGitPreparePullRequestThreadRpc,
  WsVcsListRefsRpc,
  WsVcsCreateWorktreeRpc,
  WsVcsRemoveWorktreeRpc,
  WsVcsCreateRefRpc,
  WsVcsSwitchRefRpc,
  WsVcsInitRpc,
  WsReviewGetBranchCommitsRpc,
  WsReviewGetDiffPreviewRpc,
  WsReviewGetDiffFileContentsRpc,
  WsTerminalOpenRpc,
  WsTerminalAttachRpc,
  WsTerminalObserveRpc,
  WsTerminalWriteRpc,
  WsTerminalResizeRpc,
  WsTerminalClearRpc,
  WsTerminalCloseRpc,
  WsSubscribeTerminalMetadataRpc,
  WsPreviewOpenRpc,
  WsPreviewResizeRpc,
  WsPreviewAdjustRpc,
  WsPreviewCloseRpc,
  WsPreviewListRpc,
  WsPreviewClearProfileRpc,
  WsPreviewReportProfilesRpc,
  WsPreviewReportStatusRpc,
  WsSubscribePreviewEventsRpc,
  WsSubscribeHtmlPreviewThemeRpc,
  WsPreviewStopLocalServerRpc,
  WsSubscribeDiscoveredLocalServersRpc,
  WsDeviceConfigureRpc,
  WsDeviceListRpc,
  WsDeviceTestHostRpc,
  WsDeviceEasAccountRpc,
  WsDeviceSimlockIdentityRpc,
  WsDeviceOpenRpc,
  WsDeviceCloseRpc,
  WsDeviceShutdownRpc,
  WsDeviceDetailRpc,
  WsDeviceActionRpc,
  WsSubscribeDeviceStateRpc,
  WsSubscribeServerConfigRpc,
  WsSubscribeServerLifecycleRpc,
  WsSubscribeAuthAccessRpc,
  WsSubscribeResourceTelemetryRpc,
  WsAgentdStatusRpc,
  WsAgentdSubscribeTasksRpc,
  WsAgentdTaskRpc,
  WsAgentdSubscribeTaskOutputRpc,
  WsAgentdSubscribeTaskProgressRpc,
  WsAgentdStopTaskRpc,
  WsAgentdRecheckTaskRpc,
  WsAgentdContinueTaskRpc,
  WsAgentdLinkThreadTaskRpc,
  WsAgentdPullTaskBranchRpc,
  WsAgentdSetCloudModelSourceRpc,
  WsAgentdStartTaskRpc,
  WsAgentdRetryStartRpc,
  WsAgentdFolderTrustRpc,
  WsAgentdApprovalsRpc,
  WsAgentdAnswerApprovalRpc,
  WsAgentdInboxRpc,
  WsAgentdPeopleRpc,
  WsAgentdConnectAgentRpc,
  WsAgentdJoinTeamRpc,
  WsAgentdBackupCreateRpc,
  WsAgentdCloudSetupRpc,
  WsAgentdCloudGitHubCheckRpc,
  WsAgentdCloudGitHubConnectRpc,
  WsAgentdCloudGitHubWaitRpc,
  WsAgentdCloudReposRpc,
  WsAgentdCloudEstimateRpc,
  WsAgentdWorkspacesRpc,
  WsAgentdWorkspaceTasksRpc,
  WsAgentdWorkspaceTaskRpc,
  WsAgentdWorkspaceDefaultsRpc,
  WsAgentdWorkspaceGatewayKeyRpc,
  WsAgentdWorkspaceActionRpc,
  WsAgentdWorkspaceAgentAccessRpc,
  WsAgentdWorkspaceAgentAccessDisclosureRpc,
  WsAgentdWorkspaceSessionRpc,
  WsAgentdWorkspacePortsRpc,
  WsAgentdWorkspaceMachineRpc,
  WsAgentdWorkspaceCredentialRpc,
  WsAgentdSchedulesRpc,
  WsAgentdScheduleActionRpc,
  WsAgentdCloudReviewRpc,
  WsAgentdCloudConfigureRpc,
  WsAgentdCloudPlanSetupRpc,
  WsAgentdCloudKeyFileRpc,
  WsAgentdCloudKeyFileFixRpc,
  WsAgentdRepairServicesRpc,
  WsAgentdTaskDefaultsRpc,
  WsAgentdFolderGitRpc,
  WsAgentdGitIdentityRpc,
  WsAgentdCheckProgramRpc,
  WsAgentdSetGitIdentityRpc,
  WsAgentdSelfcheckRpc,
  WsAgentdSelfcheckSendRpc,
  WsAgentdTaskOthersRpc,
  WsAgentdSubscribeTeamNodeRpc,
  WsAgentdSetTeamNodeRpc,
  WsAgentdTeamNodeForegroundRpc,
  WsAgentdEulaRpc,
  WsAgentdAcceptEulaRpc,
  WsAgentdWorkerGatewayRpc,
  WsAgentdSetWorkerGatewayRpc,
  WsAgentdWorkerProvidersRpc,
  WsAgentdWorkerProviderActionRpc,
  WsAgentdSetupStartRpc,
  WsAgentdPermissionModeRpc,
  WsAgentdLowerPermissionModeRpc,
  WsAgentdSetMaxWorkersRpc,
  WsAgentdSkillsListRpc,
  WsAgentdSkillsInstallRpc,
  WsAgentdSkillsRemoveRpc,
  WsAgentdPluginsListRpc,
  WsAgentdPluginsRefreshRpc,
  WsAgentdPluginsInstallRpc,
  WsAgentdPluginsRemoveRpc,
  WsAgentdPluginsSetEnabledRpc,
  WsAgentdPluginsSetupRpc,
  WsAgentdPluginsSetSettingsRpc,
  WsAgentdCustomizeConnectorsListRpc,
  WsAgentdCustomizeConnectorSetEnabledRpc,
  WsAgentdCustomizeConnectorAddRpc,
  WsAgentdCustomizeConnectorRemoveRpc,
  WsAgentdCustomizeConnectorProbeRpc,
  WsAgentdCustomizeConnectorConnectStartRpc,
  WsAgentdCustomizeConnectorConnectCompleteRpc,
  WsAgentdCustomizeConnectorDisconnectRpc,
  WsAgentdCustomizeSkillReadRpc,
  WsAgentdCustomizeSkillSetEnabledRpc,
  WsAgentdHostedKnowledgeStatusRpc,
  WsAgentdHostedKnowledgePreviewRpc,
  WsAgentdHostedKnowledgeConnectRpc,
  WsAgentdHostedKnowledgeDisconnectRpc,
  WsAgentdFolderSyncCheckRpc,
  WsAgentdFolderSyncStartRpc,
  WsAgentdFolderSyncBringUpToDateRpc,
  WsAgentdSubscribeFolderSyncRpc,
  WsAgentdFolderSyncUndoRpc,
  WsAgentdFolderSyncAnswerDeletionRpc,
  WsAgentdFolderSyncForgetRpc,
  WsAgentdPluginsAddSourceRpc,
  WsAgentdPluginsRemoveSourceRpc,
  WsAgentdPluginsSetDeveloperModeRpc,
  WsAgentdPluginsAddLocalRpc,
  WsAgentdBeforeSendReviewRpc,
  WsAgentdBeforeSendConfirmRpc,
  WsAgentdBeforeSendDiscardRpc,
  WsAgentdPlaceholdersRpc,
  WsAgentdSubscribeSetupRpc,
  WsLibraosGatewayStatusRpc,
  WsLibraosGatewayConnectRpc,
  WsLibraosGatewayDisconnectRpc,
  WsCustomGatewayListRpc,
  WsCustomGatewayAddRpc,
  WsCustomGatewayRenameRpc,
  WsCustomGatewaySetHiddenModelsRpc,
  WsCustomGatewayRemoveRpc,
  WsCustomGatewayRefreshModelsRpc,
  WsLibraosGatewaySignInStartRpc,
  WsLibraosGatewaySignInWaitRpc,
  WsLibraosGatewaySignInCancelRpc,
  WsLibraosGatewayCreditsRpc,
  WsLibraosGatewayCheckoutRpc,
  WsLibraosGatewayPlansRpc,
  WsLibraosGatewayPlanCheckoutRpc,
  WsLibraosGatewaySetCloudRouteRpc,
  WsLibraosGatewaySetPlanOverageRpc,
  WsLibraosGatewayPlanResetsRpc,
  WsLibraosGatewayTeamUsageRpc,
  WsLibraosGatewayUsePlanResetRpc,
  WsLibraosGatewayTeamAccountsRpc,
  WsLibraosGatewayTeamsSummaryRpc,
  WsLibraosGatewayTeamRpc,
  WsLibraosGatewayTeamInviteRpc,
  WsLibraosGatewayTeamRevokeInviteRpc,
  WsLibraosGatewayTeamRemoveMemberRpc,
  WsLibraosGatewayTeamSetMemberLimitRpc,
  WsLibraosGatewayTeamSetBillingOnlyRpc,
  WsLibraosGatewayTeamSetInviteByLinkRpc,
  WsLibraosGatewaySwitchTeamRpc,
  WsLibraosGatewayNewTeamRpc,
  WsRelayHostStatusRpc,
  WsRelayHostRevokeDeviceRpc,
  WsRelayHostDisconnectRpc,
  WsRelayHostSetOffRpc,
  WsRelayHostSetRequireApprovalRpc,
  WsRelayHostApproveRpc,
  WsOrchestrationV2DispatchCommandRpc,
  WsOrchestrationV2GetWorkflowScriptRpc,
  WsOrchestrationV2GetNativeChildWorkRpc,
  WsOrchestrationV2StopWorkflowRpc,
  WsOrchestrationV2ForceStopThreadRpc,
  WsOrchestrationV2GetTurnItemRpc,
  WsOrchestrationV2GetTurnDiffRpc,
  WsOrchestrationV2GetFullThreadDiffRpc,
  WsOrchestrationV2SearchThreadsRpc,
  WsOrchestrationV2SearchThreadRpc,
  WsOrchestrationV2SearchThreadStreamRpc,
  WsOrchestrationV2GetArchivedShellSnapshotRpc,
  WsOrchestrationV2GetThreadFamilyRpc,
  WsOrchestrationV2GetThreadTitlesRpc,
  WsOrchestrationV2GetThreadLinkMetadataRpc,
  WsOrchestrationV2GetWorktreeThreadIdsRpc,
  WsOrchestrationV2GetOlderSettledThreadsRpc,
  WsOrchestrationV2GetThreadProjectionRpc,
  WsOrchestrationV2LaunchThreadRpc,
  WsOrchestrationV2SubscribeShellRpc,
  WsOrchestrationV2SubscribeThreadRpc,
  WsOrchestrationV2SubscribeCommandOutputRpc,
  WsOrchestrationV2SubscribePromptSuggestionRpc,
).middleware(RpcScopeAuthorization);
