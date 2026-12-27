import type { LibraosGatewayAccount } from "@t3tools/contracts/libraosGateway";

import { libraosWorkspace, type LibraosConnection } from "./libraosAccount.logic";

export type SidebarAccount =
  /** The status is not in yet. */
  | { readonly kind: "checking" }
  /** This client cannot read the status, or the read failed: nothing is claimed. */
  | { readonly kind: "unavailable" }
  | { readonly kind: "signedOut" }
  /** A pasted key: Console never told the app whose it is. */
  | { readonly kind: "apiKey"; readonly rejected: boolean }
  /** A sign-in whose answer named no email. */
  | { readonly kind: "unnamed"; readonly rejected: boolean }
  | {
      readonly kind: "account";
      readonly email: string;
      readonly initials: string;
      /** The workspace when it says more than the email, else the email's name part. */
      readonly label: string;
      /** The Gateway refuses the stored key: it is still this account's, but unusable. */
      readonly rejected: boolean;
    };

/** Two letters for the avatar: the first of two name parts (jarod.zhao → JZ), else the first two. */
export function accountInitials(email: string): string {
  const name = email.split("@")[0] ?? "";
  const parts = name.split(/[._+-]+/).filter((part) => part !== "");
  const letters =
    parts.length >= 2
      ? `${Array.from(parts[0]!)[0]}${Array.from(parts[1]!)[0]}`
      : Array.from(parts[0] ?? "")
          .slice(0, 2)
          .join("");
  return letters.toUpperCase() || "?";
}

/** What the sidebar's account button shows; `connection` is null where no environment can read it. */
export function sidebarAccount(
  connection: LibraosConnection | null,
  account: LibraosGatewayAccount | null,
): SidebarAccount {
  if (connection === null || connection.kind === "failed") return { kind: "unavailable" };
  if (connection.kind === "checking") return { kind: "checking" };
  if (connection.kind === "signedOut") return { kind: "signedOut" };
  const rejected = connection.kind === "rejected";
  if (account === null) return { kind: "apiKey", rejected };
  const email = account.email.trim();
  if (email === "") return { kind: "unnamed", rejected };
  const label = libraosWorkspace(account) ?? (email.split("@")[0] || email);
  return { kind: "account", email, initials: accountInitials(email), label, rejected };
}
