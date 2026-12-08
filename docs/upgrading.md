# Upgrading the bot stack to a new Minecraft version

The bot stack is four repos, all MCCitiesNetwork forks consumed as git dependencies:
node-minecraft-data (with minecraft-data vendored in `minecraft-data/`), node-minecraft-protocol,
prismarine-chunk and mineflayer. An upgrade changes all four. `tools/upgrade/` does every
mechanical step and checks the result; what is left is reading code and writing the fixes, listed
in a worklist.

For an agent, `.claude/skills/mc-upgrade/SKILL.md` is the short version of this document.

## The workspace

The tooling works in `$MC_UPGRADE_HOME`, by default `mc-upgrade/` next to this repo:

```text
mc-upgrade/
  repos/node-minecraft-data       clones of the MCN forks, on pc<version>-fixes branches
  repos/node-minecraft-protocol
  repos/prismarine-chunk
  cache/                          downloads (Vineflower, upstream generator artifacts, ...)
  work/<version>/                 everything for one target version:
    server/                         server jar, extracted classes, data reports
    client/, client-src/client/     client jar and libraries, decompiled sources
    worklist.md                     what is left to do
    codec-diff/, ids-report.json    the diff stage's findings
    extracted/                      the local extractor's 16 data files
    verify/                         one log per test suite
    state.json                      each stage's gate result (written only by the CLI)
```

mineflayer itself is this checkout. Create its branch for the upgrade yourself (for 26.3 it was
`pc26_3`); `doctor` creates the forks' `pc<version>-fixes` branches. `data` and `release` refuse a
repo on `master`, `main` or a detached HEAD.

## The stages

```sh
node tools/upgrade/cli.js <stage> --from <old version> --to <new version>
node tools/upgrade/cli.js status --from 26.1 --to 26.3
```

A stage refuses to start until the stages it depends on have passed. Its result goes to
`work/<version>/state.json`; `status` shows every stage, any override and how much of the
worklist is open.

| Stage | Does | Passes when |
|---|---|---|
| `doctor` | Checks the versions exist, the JDK the new version needs, node 22+, git and `gh` auth; clones or updates the forks and checks out `pc<version>-fixes` | everything is present |
| `fetch` | Downloads both server jars (classes and the vanilla `--reports`) and the new client with its libraries, sha1 checked; decompiles the client with Vineflower | all outputs present |
| `diff` | Compares packet registration order with proto.yml, the bytecode of every network codec between the two jars, and registry-backed enums with the reports; writes `worklist.md` | every comparison ran (findings are output, not failure) |
| `extract` | Compiles the vendored generator against the new client and runs it in a vanilla server | all 16 data files written |
| `data` | Puts the registry data into node-minecraft-data (see below) and checks it | ids and block states match the reports; every entity has metadata keys |
| (you) | Work through `worklist.md` | `verify` |
| `verify` (needs `data` and `diff`) | Installs the clones into mineflayer, minecraft-protocol and prismarine-chunk, runs every suite (below) | every suite passes and leaves nothing uncommitted |
| `release` | Prints the release steps | every repo is at the commit `verify` tested |

### data

- Uses the PrismarineJS generator's CI artifact `data-<version>` from a run on its default
  branch when there is one, otherwise `extract`'s output. When both exist it compares them; the
  only expected difference is `blocks.json` drops, which are rolled at random per run.
- Scaffolds the version with minecraft-data's `tools/js/incrementVersion.js` if `dataPaths.json`
  does not have it yet. This copies `latest/proto.yml` to the old version's folder, which is why
  `data` runs before any proto.yml edit.
- Applies the files the way upstream's helper-bot does, removes `supportedItems` and `rarity`
  from enchantments, and sets each entity's `metadataKeys` from the decompiled client using
  minecraft-data's own `extractPcEntityMetadata`.
- Commits its changes in node-minecraft-data (a scaffold commit, a data commit). It refuses to
  run on uncommitted changes.

If `data` reports entities without metadata keys, `tools/js/extractPcEntityMetadata.js` does not
understand the new sources: it fails quietly. For 26.3 it had to read the entity types from a new
file (node-minecraft-data `2cdb43d`). Fix it, commit, run `data` again.

### verify

Every suite runs, even after one fails. The data build (`compileProtocol.js`) and
node-minecraft-data's generated index run first; then, in parallel (half the cores): the `tools/js`
tests; node-minecraft-data's tests; protocol lint and its tests for the new version
(`-g "<version>v"`); chunk tests; mineflayer lint, internal tests one process per tested version (as
CI does), and external tests for the new version. The two that start a server run with the new
version's JDK and `--retries 3`, as mineflayer's CI does.

`verify` refuses uncommitted changes and untracked files in any of the four repos: the copies it
installs would include them, but the commit it records would not. List a file that is not part of
the work (a local trace, say) in that repo's `.git/info/exclude`. It fails if a suite leaves changes
behind: the data build regenerates `protocol.json`, so commit it after editing proto.yml. A suite
that runs no tests fails too, and so does a repo that gets a new commit while the suites run. On
success it records each repo's commit as it was when the run started; `release` refuses if any repo
has moved since.

### Gates and overrides

Overrides are for a person. `--force --reason "<why>"` asks on an interactive terminal for the
line `override <stage>` and refuses without one; the override is recorded and shown by `status`.
Claude Code is denied running the CLI with `--force`, touching `state.json` and merging PRs
(`.claude/settings.json`).

## Working the worklist

Tick an item (`- [x]`) when it is handled or confirmed to need nothing. Re-running a stage keeps
the ticks.

### Packets

Rows are matched to the jar through the `# MC: <Class>` comment above each packet type in
proto.yml (inner classes as `Outer.Inner`). An added packet needs its type, its `# MC:` comment
and a row at the jar's position. In the play tables rows are a `- name` list, elsewhere
`0xNN: name`; the `if name: packet_x` list under `params` maps them to types. A row reported as
"renamed or replaced" sits where the jar now has a different class: compare the new codec with the
row's layout, fix it and the comment (26.3: `spectate_entity` became
`ServerboundSpectatorActionPacket`, an optional entity id).

### Codecs

Each changed class has `codec-diff/<class>.old.txt` and `.new.txt`: the members that decide the
wire format, normalised so only real changes show. To read a layout:

```sh
javap -c -p -v -cp work/<version>/server/classes net.minecraft.network.protocol.game.ClientboundXPacket
```

- `StreamCodec.composite(codecA, getterA, codecB, getterB, ..., constructor)`: the fields are
  written in argument order. In `static {}` the codecs are the `getstatic` loads before the
  `invokedynamic`s; the getters are method handles, listed in order in the `BootstrapMethods`
  table at the end of `javap -v` (`REF_invokeVirtual ...ClientboundXPacket.entityId:()I`).
- Hand-written codecs show as a `write(FriendlyByteBuf)` or a lambda taking a `ByteBuf`; read
  the calls in order.
- Common building blocks: `ByteBufCodecs.VAR_INT` (varint), `OPTIONAL_VAR_INT` (0 for none, else
  id + 1), `BOOL`, `BIT_SET` (since 26.3 a varint length and `BitSet.toByteArray()`),
  `ByteBufCodecs.optional(x)` (bool then x), `x.apply(ByteBufCodecs.list())` (varint count).

Decompiled sources are easier to read but are not the wire truth; the bytecode is. The client
sources are in `work/<version>/client-src/client/`.

### proto.yml and protodef

- proto.yml is `minecraft-data/data/pc/latest/proto.yml` in node-minecraft-data. Commit edits
  promptly: a checkout of the file once wiped uncommitted fixes.
- An array count cannot reference a field read earlier; model such cases as explicit switch
  cases (26.3's stepped entity movement).
- An anonymous container inside a named one does not merge its fields into the parent.
- Run the data build (`node compileProtocol.js` in `minecraft-data/tools/js`) and commit the
  regenerated `protocol.json` with the proto.yml change.

### Registries

Enums in proto.yml that follow a registry (particles, command argument types, data component
types) must list the registry's entries in protocol id order. The item says what is missing,
extra or out of order.

### Behaviour

Client changes that do not show in codecs: the player action enum, teleport handling, swing and
attack, movement validation, interact and use-item swings, villager trading. Read the named files
in the decompiled client and check mineflayer still sends what vanilla sends. Do not infer
behaviour from test failures; in 26.3 that misled twice.

Version-specific behaviour in mineflayer goes through minecraft-data's
`data/pc/common/features.json` (kept sorted by name; a test enforces it), not version checks.

### Extractor

When `extract` fails to compile, port `tools/upgrade/extractor/src` to the new version: see
`tools/upgrade/extractor/README.md`. `data` checks the result against the server's reports.

## Before writing a fix

Check upstream first: PrismarineJS master may already have it (26.3's login `sessionId` was
already in minecraft-protocol). Taking upstream work is fine; taking other people's version
branches or PRs needs asking.

## Gotchas from 26.3

- Clone data repos with `core.autocrlf=false` (`doctor` does). CRLF reorders entity metadata keys
  and makes the data build show thousands of phantom changes.
- A fork's own `package.json` must depend on the MCN data fork: mineflayer's `overrides` do not
  reach a fork's CI.
- Upstream's version scaffold commits add CI steps that swap in PrismarineJS data; remove them.
- A new fork needs Actions enabled in GitHub before its CI runs.
- Merge with merge commits (`--merge`) so pinned SHAs stay valid.
- Run the tests with the Java the version needs (26.3: Java 25).

## Release

`release` prints the steps: push the branches, open the PRs in the MCN forks, merge
node-minecraft-data first and then protocol and chunk, point mineflayer's three fork dependencies
at `#master`, wait for CI, merge mineflayer. A person merges.

## History

`tools/upgrade/history/26.3/` has the 26.3 round's change table and its one-off scripts, as
worked examples of the fixes a version can need.
