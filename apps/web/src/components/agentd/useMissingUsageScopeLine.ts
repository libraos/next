import { useGT } from "gt-react";

/** The one line every usage view shows for a key Console refuses usage reads (no `budget` scope). */
export function useMissingUsageScopeLine() {
  const gt = useGT();
  return gt`This LibraOS key can't read usage. Sign out and sign in again, or connect a key that has the budget scope.`;
}
