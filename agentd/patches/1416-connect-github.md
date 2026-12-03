# 1416 Connect GitHub for Cloud Workers

- `apps/server/src/auth/RpcAuthorization.ts` — authorize the read for GitHub access on an environment.
- `apps/server/src/auth/RpcAuthorization.test.ts` — verify the read scope and the maintainer scope for connecting GitHub.
- `apps/server/src/observability/RpcInstrumentation.ts` — attribute the GitHub reads and connection to AgentD.
- `apps/server/src/ws.ts` — route the GitHub RPCs to the Engine bridge; `customGateway` joins the split handler group, as the other group crossed TypeScript's instantiation limit again.
- `packages/contracts/src/clientRpcPermissions.ts` — guard GitHub connection commands with the environment maintainer scope.
- `packages/contracts/src/rpc.ts` — register GitHub access and connection RPCs.
- `apps/web/src/i18n/translations/de.json` — translate Cloud Workers GitHub setup and access.
- `apps/web/src/i18n/translations/en.json` — regenerate Cloud Workers GitHub copy.
- `apps/web/src/i18n/translations/es.json` — translate Cloud Workers GitHub setup and access.
- `apps/web/src/i18n/translations/fr.json` — translate Cloud Workers GitHub setup and access.
- `apps/web/src/i18n/translations/ja.json` — translate Cloud Workers GitHub setup and access.
- `apps/web/src/i18n/translations/ko.json` — translate Cloud Workers GitHub setup and access.
- `apps/web/src/i18n/translations/pt-BR.json` — translate Cloud Workers GitHub setup and access.
- `apps/web/src/i18n/translations/ru.json` — translate Cloud Workers GitHub setup and access.
- `apps/web/src/i18n/translations/sv.json` — translate Cloud Workers GitHub setup and access.
- `apps/web/src/i18n/translations/zh.json` — translate Cloud Workers GitHub setup and access.
