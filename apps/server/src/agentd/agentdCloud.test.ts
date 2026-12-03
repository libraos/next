import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { cloudCommandsOf } from "./agentdCloud.ts";

it.effect(
  "finds cloud setup --key-file in wrapped and one-line usage, and only in setup's own form",
  () =>
    Effect.gen(function* () {
      // `libraos-core help cloud` from v0.1.31-rc1, printed to a pipe as the app runs it.
      const RC1_HELP = yield* (yield* FileSystem.FileSystem).readFileString(
        `${import.meta.dirname}/__fixtures__/help-cloud-v0.1.31-rc1.txt`,
      );
      const rc1WithoutKeyFile = RC1_HELP.replace(
        "[--key-file FILE|- | --session-file",
        "[--session-file",
      );
      expect(rc1WithoutKeyFile).not.toBe(RC1_HELP);
      const rc1KeyFileFormat = RC1_HELP.replace(
        "[--key-file FILE|- | --session-file",
        "[--key-file-format FORMAT | --session-file",
      );
      expect(rc1KeyFileFormat).not.toBe(RC1_HELP);
      const cases: ReadonlyArray<readonly [string, { setup: boolean; github: boolean }]> = [
        [RC1_HELP, { setup: true, github: true }],
        [
          "usage: agentd cloud sync | balance | setup [--url URL] [--key-file FILE|-] [--dry-run] [--json]",
          { setup: true, github: false },
        ],
        [
          "usage: agentd cloud balance | setup [--url URL] [--key-file FILE|-]\n  github connect | status | access",
          { setup: true, github: true },
        ],
        [
          "usage: libraos-core cloud setup [--url URL]\n         [--session-file FILE|- | --key-file FILE|-]",
          { setup: true, github: false },
        ],
        ["usage: agentd cloud sync | balance", { setup: false, github: false }],
        // Setup without --key-file; connect's --key-file and the prose's are no part of it.
        [rc1WithoutKeyFile, { setup: false, github: true }],
        // Another flag that starts with --key-file is not --key-file.
        [rc1KeyFileFormat, { setup: false, github: true }],
        [
          "usage: agentd cloud setup [--url URL] [--key-file=FILE] [--dry-run]",
          { setup: true, github: false },
        ],
        [
          "usage: agentd cloud connect [--url URL] [--key-file F] | setup [--url URL] [--dry-run]",
          { setup: false, github: false },
        ],
        [
          "usage: libraos-core cloud balance\n     | setup [--url URL]\n         [--dry-run]\nsetup reads the key with --key-file -.",
          { setup: false, github: false },
        ],
        // Indented prose is no wrapped form: only a line deeper than the form's first word is.
        [
          [
            "usage: libraos-core cloud setup [--url URL]",
            "         [--session-file FILE|- --issuer URL [--yes]]",
            "         [--dry-run] [--json]",
            "  To connect the knowledge base, use --key-file FILE.",
            "     | connect [--url URL] [--key-file FILE]",
          ].join("\n"),
          { setup: false, github: false },
        ],
      ];
      for (const [help, commands] of cases) expect(cloudCommandsOf(help)).toEqual(commands);
    }).pipe(Effect.provide(NodeServices.layer)),
);
