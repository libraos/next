import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";

const TAGS: Readonly<Record<string, PlatformError.SystemErrorTag>> = {
  EACCES: "PermissionDenied",
  EBUSY: "Busy",
  EEXIST: "AlreadyExists",
  EPERM: "PermissionDenied",
};

/** The error a disk gives, with the code Node puts in it. */
const diskError = (code: string, method: string, path: string) =>
  PlatformError.systemError({
    _tag: TAGS[code] ?? "Unknown",
    module: "FileSystem",
    method,
    pathOrDescriptor: path,
    cause: Object.assign(new Error(code), { code }),
  });

type Move = "rename" | "link" | "remove" | "write" | "read" | "makeDirectory";

/** What a test makes a disk do. Each is asked right before the real call, of a path with "/". */
export interface DiskFaults {
  /** An error code to fail with, or null to go on. */
  fail: (move: Move, path: string) => string | null;
  /** Runs before the call, as another program would. One that never ends is where a crash is. */
  before: (move: Move, path: string) => Effect.Effect<void>;
}

export const noFaults = (): DiskFaults => ({ fail: () => null, before: () => Effect.void });

/** The real disk, but for what `faults` says when a call is made. */
export const layerFaultyDisk = (faults: DiskFaults) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const real = yield* FileSystem.FileSystem;
      const { sep } = yield* Path.Path;
      const through = <A>(
        move: Move,
        path: string,
        call: Effect.Effect<A, PlatformError.PlatformError>,
      ) =>
        Effect.suspend(() => faults.before(move, path.replaceAll(sep, "/"))).pipe(
          Effect.interruptible,
          Effect.andThen(
            Effect.suspend(() => {
              const code = faults.fail(move, path.replaceAll(sep, "/"));
              return code === null ? call : Effect.fail(diskError(code, move, path));
            }),
          ),
        );
      return FileSystem.make({
        ...real,
        // Asked for both names: a lock or an edit is of the file at either.
        rename: (from, to) => through("rename", from, through("rename", to, real.rename(from, to))),
        link: (from, to) => through("link", to, real.link(from, to)),
        remove: (path, options) => through("remove", path, real.remove(path, options)),
        readFile: (path) => through("read", path, real.readFile(path)),
        makeDirectory: (path, options) =>
          through("makeDirectory", path, real.makeDirectory(path, options)),
        open: (path, options) =>
          options?.flag === undefined || options.flag === "r"
            ? real.open(path, options)
            : real.open(path, options).pipe(
                Effect.map((file) => ({
                  ...file,
                  [FileSystem.FileTypeId]: FileSystem.FileTypeId,
                  stat: file.stat,
                  sync: file.sync,
                  writeAll: (bytes: Uint8Array) =>
                    // Half of it lands first, as when a disk fills up on the way.
                    Effect.suspend(() => {
                      const code = faults.fail("write", path.replaceAll(sep, "/"));
                      return code === null
                        ? file.writeAll(bytes)
                        : file
                            .writeAll(bytes.subarray(0, bytes.length / 2))
                            .pipe(Effect.andThen(Effect.fail(diskError(code, "write", path))));
                    }),
                })),
              ),
      });
    }),
  );

/** The disk as on Windows and macOS: a name is found however it is written, and keeps its own. */
export const layerIgnoringCase = Layer.effect(
  FileSystem.FileSystem,
  Effect.gen(function* () {
    const real = yield* FileSystem.FileSystem;
    const paths = yield* Path.Path;
    const actual = Effect.fnUntraced(function* (path: string) {
      const { root } = paths.parse(path);
      let at = root;
      for (const name of path.slice(root.length).split(paths.sep).filter(Boolean)) {
        const names = yield* real
          .readDirectory(at)
          .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
        const found = Option.fromUndefinedOr(
          names.find((each) => each === name) ??
            names.find((each) => each.toLowerCase() === name.toLowerCase()),
        );
        at = paths.join(
          at,
          Option.getOrElse(found, () => name),
        );
      }
      return at;
    });
    const one =
      <Rest extends Array<unknown>, A>(
        call: (path: string, ...rest: Rest) => Effect.Effect<A, PlatformError.PlatformError>,
      ) =>
      (path: string, ...rest: Rest) =>
        actual(path).pipe(Effect.flatMap((place) => call(place, ...rest)));
    return FileSystem.make({
      ...real,
      lstat: one(real.lstat),
      stat: one(real.stat),
      access: one(real.access),
      readFile: one(real.readFile),
      readDirectory: one(real.readDirectory),
      readDirectoryEntries: one(real.readDirectoryEntries),
      remove: one(real.remove),
      makeDirectory: one(real.makeDirectory),
      rename: (from, to) =>
        Effect.all([actual(from), actual(to)]).pipe(
          Effect.flatMap(([source, place]) => real.rename(source, place)),
        ),
      link: (from, to) => actual(to).pipe(Effect.flatMap((place) => real.link(from, place))),
    });
  }),
);
