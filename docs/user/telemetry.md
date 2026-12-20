# Product usage data

By default, LibraOS Next sends no product usage events, crash reports or connection
traces to its makers or to upstream. With no configuration, the server sends nothing to
PostHog and fetches nothing from upstream's servers.

The app still uses the network. Some requests start on their own: it checks which
providers are installed and signed in, and checks for provider updates unless you turn
that setting off. The desktop app checks the `libraos/next` releases on GitHub for app
updates ([Updating](./updating.md#update-the-desktop-app)). Listing, installing or removing Skills can fetch `catalog.json` from `libraos/skills` at `raw.githubusercontent.com`, normally no more than once every 24 hours for each server. Installing a Skill also fetches its source repository's file listing from `api.github.com` and its files from `raw.githubusercontent.com`. GitHub receives the server's outgoing IP address, the request time and the requested paths, along with HTTP headers including a User-Agent and tracing identifiers. An administrator can block these requests with the [managed policy](./managed-policy.md) limit `skillCatalog: false`. The rest follow from what you do: your
providers' CLIs talking to their vendors, source control, provider installs, speech
model downloads, and similar actions.

## Analytics you configure

The server sends product usage events only when both `LIBRAOS_NEXT_POSTHOG_KEY` and
`LIBRAOS_NEXT_POSTHOG_HOST` are set in its environment. It then sends them to that host;
whoever runs the host receives them. Events include the provider, model, reasoning
effort, permission mode, turn and request results, duration, release channel, and
token counts when available, associated with hashed account or installation
identifiers. They do not include prompts, responses, file contents, authentication
tokens, conversation IDs, raw provider events, or child-agent output.

To keep events off even when those variables are set, set
`LIBRAOS_NEXT_TELEMETRY_ENABLED=false` in the server's environment before starting it. An
administrator can turn them off for the server and desktop app with a
[managed policy](./managed-policy.md#other-capabilities).

This setting covers product usage events only. Diagnostics you export to an
OpenTelemetry receiver (below) are separate: remove the endpoints, or set
`LIBRAOS_NEXT_OTEL_SDK_DISABLED=true` and restart, to stop those.

The desktop app reads `LIBRAOS_NEXT_TELEMETRY_ENABLED` from your shell profile (for
example `~/.zshrc`) on macOS and Linux, so export it there and restart the app. On
Windows, set it as a user environment variable.

Each `LIBRAOS_NEXT_` variable on this page can also be written with the earlier
`T3CODE_` prefix; when both are set, `LIBRAOS_NEXT_` wins.

## Hosted relay and mobile diagnostics

Upstream's hosted relay, its relay connection traces and mobile crash reports are not
part of LibraOS Next: the releases have no hosted relay configured, so none of these are
sent. Agent activity for phone notifications goes only to the LibraOS Console, and only
from computers signed in to your LibraOS account with remote access on, as described
below. For each thread it holds the project and thread titles, the model, its state and a
short status line.

The LibraOS Next phone apps send no analytics, crash reports or traces. Signed out, they
talk only to the computers you pair them with, and notifications arrive while the app is
open. Signed in to your LibraOS account, the phone also talks to the LibraOS Console: to
sign in, to find your computers and reach them through its relay, and to register the
phone for notifications. Your computers signed in to the same account tell the Console
when an agent needs you or finishes, and the Console sends the notification through Apple
or Google. It carries the project and thread titles unless you turn on **Hide names in
notifications**. Signing the phone out removes its registration.

## Export diagnostics to your own receiver

To send traces, metrics, or logs to an OpenTelemetry receiver, open
**Settings > Maintenance > Diagnostics**, select an environment, and enter each signal's OTLP HTTP
endpoint under **OpenTelemetry export** (for example `http://localhost:4318/v1/traces`). Save, then
restart that environment's server. The receiver must be reachable from the server's machine.
**Test** sends an empty export from the server to check an endpoint before or after you save it;
saved endpoints are checked when the section opens. Checks send authentication headers only to
the signal's currently running endpoint and do not follow redirects. To check a new endpoint
that requires authentication, save it and restart the server first.

`LIBRAOS_NEXT_OTLP_*_URL` and standard `OTEL_EXPORTER_OTLP_*` environment variables override the saved
settings. An overridden signal shows **Set by environment** and names the variable that set it, and its
**Test** checks the running endpoint instead of the field. For endpoints saved here or set with `LIBRAOS_NEXT_OTLP_*_URL`, set `LIBRAOS_NEXT_OTLP_HEADERS` for
receivers that need authentication and `LIBRAOS_NEXT_OTLP_PROTOCOL=http/protobuf` for receivers that do
not accept JSON. An endpoint set with `OTEL_EXPORTER_OTLP_*` takes its headers and protocol from
`OTEL_EXPORTER_OTLP_HEADERS` and `OTEL_EXPORTER_OTLP_PROTOCOL` instead.
