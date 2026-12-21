# Relay attachments: send and open files when the phone reaches its computer through the relay

A relay environment's address (`https://<host id>.relay.invalid/`, see `relay-phone.md`) resolves
only inside the app's relay transport. Native networking (expo-file-system uploads and downloads,
AVKit, expo-video, expo-image, Quick Look) cannot reach it. For a relay address the bytes now go
through `relayAwareFetch` in JS: uploads POST them, and everything native gets a local copy
downloaded through the relay. Direct, LAN and https addresses keep their native paths.

Our code is `apps/mobile/src/features/agentd/relay/relayAssets.ts` (address check, upload,
download, streamed reads), `useRelayFileCopy.ts` (a local copy for native players) and
`relayImageCache.ts` (image copies shared per image identity, cleared each launch because signed
URLs change on every mint).

The relay answers with a whole response, so a relay transfer holds the file in memory and reports
upload progress only at the end. Video thumbnails are skipped over the relay rather than
downloading the whole video.

## Upstream files changed

- `apps/mobile/src/lib/attachmentUpload.ts`: relay uploads POST the bytes through the relay instead of `file.upload`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/lib/attachmentUpload.test.ts`: relay uploads use the relay fetch, and a refused relay upload deletes the minted upload. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/lib/attachmentDownload.ts`: downloads of relay addresses (share, save, open, preview copies) go through the relay. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/lib/attachmentDownload.test.ts`: a relay preview download skips native networking.
- `apps/mobile/src/components/ui/VideoPreviewModal.tsx`: AVKit plays a copy of a relay video downloaded through the relay. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/components/ui/FilePreviewSession.tsx`: Quick Look, ACTION_VIEW and the image viewer open a downloaded copy of a relay file. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/components/MediaVideoPlayer.tsx`: the inline player plays a downloaded copy of a relay video and deletes it when replaced or unmounted. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/lib/videoThumbnails.ts`: no thumbnail for a relay video.
- `apps/mobile/src/lib/attachmentDocument.ts`: attachment text reads a relay address through the relay. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/lib/assetImageSource.ts`: `useLocalImageUri` and `useAssetImageSource` give expo-image a local copy of a relay image.
- `apps/mobile/src/native/useMarkdownImageSource.ts`: the native markdown image loader gets a local copy of a relay image. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/threads/ThreadMarkdownImage.tsx`: markdown images and SVG reads of relay addresses. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/threads/ThreadFeed.tsx`: message images use `useAssetImageSource`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/threads/ComposerQueuedEdit.tsx`: queued edit thumbnails use `useAssetImageSource`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/threads/QuestionAnswerHistory.tsx`: answer images use `useAssetImageSource`, and a relay answer file is shared instead of opened in a browser. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/threads/ThreadQueueControl.tsx`: queue thumbnails use `useAssetImageSource`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/threads/thread-work-log.tsx`: native app tool icons load a local copy of a relay icon. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/components/ComposerContextAttachment.tsx`: context attachment images use `useAssetImageSource`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/files/WorkspaceFileImagePreview.tsx`: workspace image previews load a local copy of a relay image.
- `apps/mobile/src/features/pull-requests/PullRequestMedia.tsx`: pull request image cards load a local copy of a relay image, and media type detection goes through the relay. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/files/ZipArchiveView.tsx`: zip archives at a relay address download through the relay. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/files/AudioFilePreview.tsx`: the audio player opens a local copy of a relay file.
- `apps/mobile/src/features/threads/ThreadInlineFilePreview.tsx`: inline audio plays a local copy of a relay file. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/files/ThreadFilesRouteScreen.tsx`: Open in browser is not offered for a relay address. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
