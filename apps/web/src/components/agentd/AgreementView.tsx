import { T, useGT } from "gt-react";
import type { ReactNode } from "react";

import { AgreementMarkdown } from "./AgreementMarkdown";

const EULA_URL = "https://libraos.com/eula";

/** The agreement as LibraOS Engine carries it, wherever the person is asked to accept it. */
export function AgreementView({
  text,
  problem,
}: {
  readonly text: string | undefined;
  /** Why it couldn't be read; it stands in the text's place. */
  readonly problem: ReactNode;
}) {
  const gt = useGT();
  return (
    <>
      {problem ? (
        <p role="alert" className="text-destructive text-sm">
          {problem}
        </p>
      ) : (
        <div
          role="document"
          aria-label={gt`LibraOS Engine End User Agreement`}
          tabIndex={0}
          className="max-h-72 overflow-y-auto rounded-lg border border-border p-3"
        >
          {text ? <AgreementMarkdown text={text} /> : <p className="text-xs">{gt`Loading…`}</p>}
        </div>
      )}
      <p className="text-muted-foreground text-sm">
        <T>
          Also at{" "}
          <a className="underline" href={EULA_URL} target="_blank" rel="noreferrer noopener">
            libraos.com/eula
          </a>
          .
        </T>
      </p>
    </>
  );
}
