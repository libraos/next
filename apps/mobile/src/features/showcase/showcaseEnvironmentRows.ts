import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";

const SHOWCASE_LOCAL_ENVIRONMENT_DISPLAY_URLS: Readonly<Record<string, string>> = {
  "Work laptop": "http://work-laptop.local:3773/",
  "Build server": "http://build-server.local:3773/",
  "Cloud workspace": "https://workspace.example.com/",
};

/** The address a store screenshot shows for a sample computer, in place of the capture host's loopback one. */
export function showcaseEnvironmentDisplayUrl<Actual extends string | null>(
  environmentLabel: string,
  actualDisplayUrl: Actual,
): string | Actual {
  return SHOWCASE_LOCAL_ENVIRONMENT_DISPLAY_URLS[environmentLabel] ?? actualDisplayUrl;
}

export function applyShowcaseLocalEnvironmentDisplayUrls(
  environments: ReadonlyArray<ConnectedEnvironmentSummary>,
): ReadonlyArray<ConnectedEnvironmentSummary> {
  return environments.map((environment) => ({
    ...environment,
    displayUrl: showcaseEnvironmentDisplayUrl(environment.environmentLabel, environment.displayUrl),
  }));
}

export function resolveShowcaseEnvironmentUpdateDisplayUrl(input: {
  readonly actualDisplayUrl: string;
  readonly presentedDisplayUrl: string;
  readonly submittedDisplayUrl: string;
}): string {
  return input.submittedDisplayUrl === input.presentedDisplayUrl
    ? input.actualDisplayUrl
    : input.submittedDisplayUrl;
}
