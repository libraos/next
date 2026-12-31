import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it, vi } from "@effect/vitest";
import * as NetService from "@t3tools/shared/Net";
import * as Effect from "effect/Effect";
import type * as Command from "effect/cli/Command";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as TestConsole from "effect/testing/TestConsole";

import packageJson from "../package.json" with { type: "json" };
import { makeCli, runCliWith } from "./binCli.ts";
import { printCliVersion } from "./cliVersion.ts";

const CliTestLayer = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NetService.layer,
  FetchHttpClient.layer,
);

it.effect("root help stubs describe each subcommand like the subcommand itself", () =>
  Effect.gen(function* () {
    const describe = (cli: Command.Command.Any) =>
      cli.subcommands
        .flatMap((group) => group.commands)
        .map(({ name, description, shortDescription }) => ({
          name,
          description,
          shortDescription,
        }));
    const stubs = describe(yield* makeCli({ args: [], cloudEnabled: true }));
    const loaded = describe(yield* makeCli({ cloudEnabled: true }));
    assert.deepStrictEqual(stubs, loaded);
  }),
);

it.effect("root help uses the LibraOS CLI names and hides the hosted relay", () =>
  Effect.gen(function* () {
    const cli = yield* makeCli({ args: ["--help"] });
    assert.include(cli.description ?? "", "`libraos up`");
    assert.notInclude(cli.description ?? "", "`t3`");
    assert.notInclude(cli.description ?? "", "T3CODE_");
    const commands = cli.subcommands.flatMap((group) => group.commands);
    assert.isTrue(commands.some((command) => command.name === "connect" && command.unlisted));
    assert.isTrue(commands.some((command) => command.name === "relay" && !command.unlisted));
  }),
);

it.effect("makeCli eagerly loads real subcommands for --wizard=true", () =>
  Effect.gen(function* () {
    const cli = yield* makeCli({ args: ["--wizard=true"] });
    const serviceSubcommand = cli.subcommands
      .flatMap((group) => group.commands)
      .find((command) => command.name === "service");
    assert.isDefined(serviceSubcommand);
    const nestedNames = serviceSubcommand.subcommands.flatMap((group) =>
      group.commands.map((command) => command.name),
    );
    assert.include(nestedNames, "status");
    assert.include(nestedNames, "install");
  }),
);

it.effect("runCliWith renders full subcommand help for `libraos --help true service`", () =>
  Effect.gen(function* () {
    yield* runCliWith(["--help", "true", "service"], { version: "0.0.0" });
    const output = (yield* TestConsole.logLines).map(String).join("\n");

    assert.include(output, "libraos service");
    assert.include(output, "install");
    assert.include(output, "status");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it("the fast --version names the command libraos, with and without color", () => {
  const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  try {
    vi.stubEnv("TERM", "xterm");
    vi.stubEnv("NO_COLOR", "1");
    printCliVersion();
    vi.stubEnv("NO_COLOR", "");
    vi.stubEnv("FORCE_COLOR", "1");
    printCliVersion();
    const [plain, colored] = write.mock.calls.map(([text]) => String(text));
    assert.equal(plain, `libraos v${packageJson.version}\n`);
    assert.equal(colored?.replaceAll(/\x1b\[\d+m/g, ""), plain);
  } finally {
    write.mockRestore();
    vi.unstubAllEnvs();
  }
});

it.effect("--version through Effect's CLI prints the same line", () =>
  Effect.gen(function* () {
    yield* runCliWith(["--version"], { version: "9.8.7" });
    const output = (yield* TestConsole.logLines).join("").replaceAll(/\x1b\[\d+m/g, "");
    assert.equal(output, "libraos v9.8.7");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect.each([
  { shell: "bash", registered: /^complete -F _libraos (.+)$/m },
  { shell: "zsh", registered: /^ *compdef _libraos (.+)$/m },
  { shell: "zsh", registered: /^#compdef (.+)$/m },
  { shell: "powershell", registered: /-CommandName (.+?) -ScriptBlock/ },
])("--completions $shell registers every installed name: $registered", ({ shell, registered }) =>
  Effect.gen(function* () {
    yield* runCliWith(["--completions", shell], { version: "9.8.7" });
    const script = (yield* TestConsole.logLines).join("\n");
    const names = [...script.matchAll(new RegExp(registered, "gm"))].flatMap((match) =>
      (match[1] ?? "").split(/[\s,']+/).filter(Boolean),
    );
    for (const name of ["libraos", "lnext", "libraos-next", "t3"]) assert.include(names, name);
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("--completions fish covers every installed name from a file fish always loads", () =>
  Effect.gen(function* () {
    yield* runCliWith(["--completions", "fish"], { version: "9.8.7" });
    const script = (yield* TestConsole.logLines).join("\n");
    assert.include(script, "complete -c libraos ");
    for (const name of ["lnext", "libraos-next", "t3"]) {
      assert.include(script, `complete -c ${name} -w libraos`);
    }
    assert.notInclude(script, "completions/libraos.fish");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);
