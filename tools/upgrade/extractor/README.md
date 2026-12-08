# Registry data extractor

Produces the 16 registry data files of `data/pc/<version>/` (blocks, items,
entities, …) from Mojang's client jar alone, without Fabric, Gradle or
PrismarineJS CI. Used by `tools/upgrade/cli.js extract` when upstream's
[minecraft-data-generator](https://github.com/PrismarineJS/minecraft-data-generator)
has no artifact for a version yet, and to cross-check upstream's artifact
when it does.

## Where the sources come from

`src/dev/u9g/minecraftdatagenerator/` is vendored from
PrismarineJS/minecraft-data-generator at commit
`a62f88ba27849fccbde73bb6e82e3525127554f9` (MIT, see `LICENSE`, © Archengius, U9G):

| Vendored from | Files |
|---|---|
| `mc/26.3/src/main/java/.../generators/` | the 16 `*DataGenerator.java`, unchanged |
| `mc/26.3/src/main/java/.../util/` | `EmptyRenderBlockView.java` unchanged; `DGU.java` changed (below) |
| `common/src/main/java/.../generators/IDataGenerator.java` | unchanged |

Not vendored:

- `mixin/` (EULA, data pack selection, server-ready hook). `src/mcn/extractor/Launcher.java`
  does their jobs without bytecode patching. `DataPackSettingsMixin.java` also carries a
  GPL-3.0 header (it comes from SoulFire), unlike the rest of the repo.
- `common/.../MinecraftDataGenerator.java` and `DataGenerators.java`: they start through
  Fabric and find generators with ClassGraph. The launcher lists the generator classes
  from its own classes directory and writes the files the same way (gson `JsonWriter`,
  two-space indent).
- `FieldHelper.java`: unused by the 26.3 generators.

## Changes to vendored files

- `util/DGU.java`: the running server is set by the launcher (`DGU.setServer`) instead of
  read from `FabricLoader.getInstance().getGameInstance()`.

## How the launcher runs

1. Writes `eula.txt` and a `server.properties` whose `initial-enabled-packs` lists every
   feature flag (`FeatureFlags.REGISTRY.allFlags()`), the same set upstream's
   `DataPackSettingsMixin` selects. Each run uses a fresh directory, so the world is new
   and the initial packs apply.
2. Calls `net.minecraft.server.Main.main("--nogui")`. Main returns once the server thread
   is started, after registering a shutdown hook thread that holds the `DedicatedServer`.
   The launcher reads the server from that hook (`java.lang.ApplicationShutdownHooks`,
   hence `--add-opens java.base/java.lang=ALL-UNNAMED`).
3. Waits for `MinecraftServer.isReady()`, then runs every generator on the server thread
   (`server.submit`) and halts the JVM: exit 0 if all generators succeeded, 1 otherwise.

Compile-only dependency not shipped by Mojang: `org.jetbrains:annotations` (for
`EmptyRenderBlockView`'s `@Nullable`), pinned by sha1 in `lib/extractor.js`.

## Agreement with upstream

On 26.3 the output matches upstream's artifact (`gh run download 43550989174 -R
PrismarineJS/minecraft-data-generator -n data-26.3`) in all 16 files
(`test/extractor.acceptance.test.js`), except one field that is random in both:

- `blocks.json` `[*].drops`: the generator rolls each block's loot table once with the
  world's random source, so blocks with chance-based drops (leaves, dead bush, mushroom
  blocks, stems, vines) get a different sample on every run, upstream's included.
  `NONDETERMINISTIC` in `lib/compare-data.js` leaves that path out of comparisons.

## Porting to a new version

The generators use Minecraft's internal API, so a new version can break their
compilation. `extract` then fails with javac's errors and adds a worklist item. Port by
comparing with upstream's `mc/<new version>` folder if it exists, or by fixing the
compile errors against the decompiled client sources (`work/<version>/client-src`).
Record every change in the table above.
