import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { PlugIcon } from "lucide-react";
import type { ReactElement } from "react";

import { useLibraosGatewayConnected } from "../../lib/libraosGatewayState";
import { WELCOME_ROLES, type WelcomeRole } from "../../onboarding/welcomeState";
import { Button } from "../ui/button";
import { WelcomeLibraosRow } from "./WelcomeLibraosRow";

type Role = (typeof WELCOME_ROLES)[number];

export function useRoleLabels(): Record<Role, string> {
  const gt = useGT();
  return {
    legal: gt({ context: "a person's field of work" })`Legal`,
    finance: gt`Finance and accounting`,
    sales: gt`Sales and marketing`,
    operations: gt({ context: "a person's field of work" })`Operations`,
    engineer: gt`Engineer or developer`,
    other: gt({ context: "a person's field of work" })`Other`,
  };
}

/** The Welcome page's first question; the answer only picks what setup recommends. */
export function WelcomeRoleQuestion({
  onChoose,
}: {
  readonly onChoose: (role: NonNullable<WelcomeRole>) => void;
}) {
  const gt = useGT();
  const labels = useRoleLabels();
  return (
    <section aria-label={gt`Your field`}>
      <h2 className="text-center text-base font-medium text-foreground">
        <T>What is your field?</T>
      </h2>
      <p className="mt-1 mb-4 text-center text-xs text-muted-foreground">
        <T>Setup recommends what fits it. You can change it later.</T>
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        {WELCOME_ROLES.map((role) => (
          <button
            key={role}
            type="button"
            className="rounded-lg border bg-card px-4 py-3 text-start text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => onChoose(role)}
          >
            {labels[role]}
          </button>
        ))}
      </div>
      <div className="mt-3 flex justify-center">
        <Button variant="ghost" size="sm" onClick={() => onChoose("skipped")}>
          {gt({ context: "verb, skips choosing a field" })`Skip`}
        </Button>
      </div>
    </section>
  );
}

/**
 * Setup for every field but engineering: a LibraOS sign-in gives the models through the Gateway,
 * so no coding agent, Git or terminal is asked for. Continue opens Connectors.
 */
export function WelcomeChatSetup({
  environmentId,
  role,
  gatewayLink,
  busy,
  onContinue,
  onSkip,
  onChangeRole,
}: {
  readonly environmentId: EnvironmentId;
  readonly role: Exclude<WelcomeRole, "engineer" | null>;
  readonly gatewayLink: ReactElement;
  readonly busy: boolean;
  readonly onContinue: () => void;
  readonly onSkip: () => void;
  readonly onChangeRole: () => void;
}) {
  const gt = useGT();
  const connected = useLibraosGatewayConnected(environmentId);
  return (
    <section aria-label={gt`Setup`}>
      <ol className="space-y-2.5">
        <WelcomeLibraosRow environmentId={environmentId} gatewayLink={gatewayLink} chatOnly />
        <li className="flex min-h-16 items-center gap-3 rounded-lg border bg-card px-4 py-3">
          <PlugIcon className="size-6 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-foreground">
              <T>Connect your apps</T>
            </span>
            <p className="text-xs leading-relaxed text-muted-foreground">
              <T>
                Next, add an app such as your case or document system from Connectors, then sign in
                to it in your browser. Chats can then use it.
              </T>
            </p>
          </div>
        </li>
      </ol>
      <div className="mt-7 flex justify-center">
        <Button disabled={!connected || busy} onClick={onContinue}>
          {busy ? gt`Starting…` : gt`Continue to Connectors`}
        </Button>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2">
        {connected ? null : (
          <Button variant="ghost" size="sm" disabled={busy} onClick={onSkip}>
            <T>Skip for now</T>
          </Button>
        )}
        <Button variant="ghost" size="sm" disabled={busy} onClick={onChangeRole}>
          {role === "skipped" ? gt`Choose your field` : gt`Change your field`}
        </Button>
      </div>
    </section>
  );
}
