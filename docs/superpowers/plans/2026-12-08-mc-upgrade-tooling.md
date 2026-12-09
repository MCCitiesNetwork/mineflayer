# Minecraft Upgrade Tooling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A gated CLI, runbook and Claude Code skill that take the bot stack (minecraft-data, minecraft-protocol, prismarine-chunk, mineflayer) from one Minecraft version to the next, able to produce registry data and client sources from Mojang's jars alone.

**Architecture:** Node CLI at `tools/upgrade/cli.js` with one module per stage under `tools/upgrade/lib/stages/`. Stages read and write a per-version workspace outside git (`$MC_UPGRADE_HOME/work/<ver>/`) and record gate results in its `state.json`. A vendored copy of PrismarineJS/minecraft-data-generator's Java sources runs from our own launcher against Mojang's client jar.

**Tech Stack:** Node 22 (CommonJS, `standard` lint, mocha), JDK per version JSON (25 for 26.3), Vineflower 1.12.0, `gh` CLI.

**Spec:** `docs/superpowers/specs/2026-12-08-mc-upgrade-tooling-design.md`

## Global Constraints

- Node for every script; Java tools called by absolute path through `execFile` with an argument array, never a shell string. Must work on Windows (Git Bash) and Linux.
- Every child process failure rejects with its exit code and stderr; no output filtering that can drop an error.
- Workspace: `$MC_UPGRADE_HOME`, default `<mineflayer>/../mc-upgrade`. Never write inside the mineflayer repo except under `tools/upgrade/`, `docs/`, `.claude/`.
- Done means merged on the four MCN forks; plugwright and Paper are out of scope.
- The agent can never override a gate or merge: `--force` needs a typed confirmation on a TTY; `.claude/settings.json` denies `--force`, edits to `state.json`, and `gh pr merge`.
- Upstream generator artifacts win over the local extractor when both exist; differences are listed either way.
- Vendored generator sources: from PrismarineJS/minecraft-data-generator commit `a62f88ba27849fccbde73bb6e82e3525127554f9`, `mc/26.3`, MIT licence kept with attribution.
- Vineflower `org.vineflower:vineflower:1.12.0` from Maven Central, sha1 verified against Maven's `.sha1`.
- Pushing work branches and opening PRs on MCN forks is allowed; nothing against PrismarineJS; no force-push.
- Tests that need network, jars or a JDK run only with `MC_UPGRADE_ACCEPTANCE=1`; unit tests run offline.

## Review Focus

- A download cut off part-way must not be reused as a cached file: downloads go to `<file>.part`, are sha1-checked, then renamed; a cache hit is sha1-checked again (Task 1).
- JDK and workspace paths with spaces (`C:/Program Files/...`) must work (Task 1).
- A version id that is not in Mojang's manifest (a typo, or `26.4` before release) fails `doctor` with the list of nearby ids, not a stack trace (Task 4).
- Re-running a stage replaces its outputs and its state entry; a failed re-run of a passed stage marks it failed again (Task 3).
- A workspace repo with uncommitted changes at `verify` or `release` time is refused, naming the repo (Tasks 7 and 8).

---

### Task 1: Foundations: processes, downloads, JDK lookup, workspace

**Files:**
- Create: `tools/upgrade/lib/proc.js`, `tools/upgrade/lib/download.js`, `tools/upgrade/lib/mojang.js`, `tools/upgrade/lib/java.js`, `tools/upgrade/lib/workspace.js`
- Test: `tools/upgrade/test/foundations.test.js`
- Modify: `package.json` (script `"upgrade:test": "mocha tools/upgrade/test"`)

**Interfaces:**
- Produces:
  - `run(cmd: string, args: string[], opts?: {cwd, env, stdio}) -> Promise<{stdout, stderr}>`; rejects with an `Error` carrying `.code`, `.stderr` on non-zero exit.
  - `download(url: string, dest: string, sha1?: string) -> Promise<string>` (returns `dest`; reuses an existing file only if its sha1 matches).
  - `getManifest() -> Promise<Manifest>`, `getVersionJson(id: string) -> Promise<VersionJson>` (throws `UnknownVersionError` listing up to 5 closest ids), `MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'`.
  - `findJdk(major: number, roots?: string[]) -> {home, java, javac, javap, jar}`; searches `JAVA_HOME`, then `roots` (default: `C:/Program Files/*/jdk-<major>*`, `/usr/lib/jvm/*<major>*`, `~/.sdkman/candidates/java/<major>*`); checks `java -version` reports the major.
  - `workspace(env = process.env) -> {home, repos: {data, protocol, chunk}, mineflayer, cache, work(ver): string}`.

- [ ] **Step 1: Write the failing tests**

```text
it('download rejects a sha1 mismatch and leaves no file', async () => {
  // local http server serving 'abc'
  await assert.rejects(download(url, dest, '0'.repeat(40)), /sha1/)
  assert.ok(!fs.existsSync(dest) && !fs.existsSync(dest + '.part'))
})
it('download re-fetches a cached file whose sha1 no longer matches', ...) // corrupt dest, expect refetch
it('findJdk finds a JDK under a root with a space in its path', ...)      // fake jdk-25 dir with bin/java script printing 'version "25'
it('findJdk throws naming the major when none matches', () => assert.throws(() => findJdk(99, [tmp]), /JDK 99/))
it('run rejects with exit code and stderr', async () => {
  await assert.rejects(run(process.execPath, ['-e', 'console.error("boom");process.exit(3)']), e => e.code === 3 && /boom/.test(e.stderr))
})
it('workspace defaults to a sibling mc-upgrade folder and honours MC_UPGRADE_HOME', ...)
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx mocha tools/upgrade/test/foundations.test.js`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement the five modules** with the interfaces above. `download` uses global `fetch`, streams to `.part`, hashes while writing.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx mocha tools/upgrade/test/foundations.test.js && npx standard tools/upgrade`
Expected: all pass, no lint errors.

- [ ] **Step 5: Commit**

```bash
git add tools/upgrade package.json
git commit -m "upgrade tooling: process, download, Mojang, JDK and workspace helpers"
```

---

### Task 2: Spike, then extractor: run the vendored generator from our own launcher

This task decides the spec's fallback option. If Step 4 cannot reach a match, stop and report to the user (fallback: run the generator's own Gradle/Fabric build) before any later task uses `extractor`.

**Files:**
- Create: `tools/upgrade/extractor/src/dev/u9g/minecraftdatagenerator/**` (vendored `mc/26.3/src/main/java` minus `mixin/`), `tools/upgrade/extractor/src/mcn/extractor/Launcher.java`, `tools/upgrade/extractor/LICENSE` (generator's MIT licence), `tools/upgrade/extractor/README.md` (source repo, commit, what was changed and why)
- Create: `tools/upgrade/lib/client.js`, `tools/upgrade/lib/extractor.js`, `tools/upgrade/lib/compare-data.js`
- Test: `tools/upgrade/test/compare-data.test.js`, `tools/upgrade/test/extractor.acceptance.test.js`

**Interfaces:**
- Consumes: `download`, `getVersionJson`, `findJdk`, `run`, `workspace` (Task 1).
- Produces:
  - `fetchClient(ver: string, dir: string) -> Promise<{jar: string, classpath: string[]}>` (client jar plus every library artifact whose `rules` allow the current OS; natives skipped).
  - `buildExtractor({jdk, classpath, outDir}) -> Promise<string>` (compiled classes dir; rejects with javac's errors).
  - `runExtractor({jdk, classpath, classesDir, runDir, outDir}) -> Promise<string[]>` (the 16 file names written to `outDir`).
  - `compareDataDirs(expectedDir: string, actualDir: string) -> Array<{file, kind: 'missing'|'extra'|'different', detail?: string}>` (parsed-JSON deep compare; `detail` names the first differing JSON path).
  - `GENERATED_FILES` = `['attributes','biomes','blockCollisionShapes','blocks','effects','enchantments','entities','foods','instruments','items','language','materials','particles','recipes','sounds','tints']`.

- [ ] **Step 1: Write the failing unit test for `compareDataDirs`**

```js
it('reports missing, extra and the first differing path', () => {
  // expected: a.json {x:[1,2]}, b.json {}; actual: a.json {x:[1,3]}, c.json {}
  assert.deepStrictEqual(compareDataDirs(exp, act), [
    { file: 'a.json', kind: 'different', detail: 'x[1]: 2 != 3' },
    { file: 'b.json', kind: 'missing' },
    { file: 'c.json', kind: 'extra' }
  ])
})
```

- [ ] **Step 2: Run it to verify it fails, implement `compare-data.js`, run it to verify it passes**

Run: `npx mocha tools/upgrade/test/compare-data.test.js`

- [ ] **Step 3: Vendor the sources and write the launcher**

Fetch `mc/26.3/src/main/java` at the pinned commit with `gh api` and copy it in, dropping `mixin/`. `Launcher.java` replaces the three mixins: write `eula.txt`; enable every pack the generator's `DataPackSettingsMixin` selects (read that file for the list; `server.properties` `initial-enabled-packs` or an equivalent); start the dedicated server and run the generator entry point (read the vendored main class and `ReadyMixin` for what it calls) once the server has finished `initServer`, then stop the server. How the launcher learns the server is ready is the builder's call; read the decompiled `net.minecraft.server.Main` and `DedicatedServer` (decompile just those two classes with Vineflower if Task 3 is not done yet).

- [ ] **Step 4: Write and run the acceptance test**

```js
// MC_UPGRADE_ACCEPTANCE=1 only
it('reproduces the upstream generator 26.3 artifacts', async function () {
  this.timeout(30 * 60 * 1000)
  // upstream: gh run download 43550989174 -R PrismarineJS/minecraft-data-generator -n data-26.3 -D <tmp>
  const diffs = compareDataDirs(upstream26_3Dir, ourOutDir)
  assert.deepStrictEqual(diffs.filter(d => !KNOWN_26_3_DIFFS.includes(d.file)), [])
})
```

`KNOWN_26_3_DIFFS` starts empty; any entry added must be explained in `tools/upgrade/extractor/README.md`.

Run: `MC_UPGRADE_ACCEPTANCE=1 npx mocha tools/upgrade/test/extractor.acceptance.test.js`
Expected: PASS. If not reachable: stop, report the diffs and the blocker to the user.

- [ ] **Step 5: Commit**

```bash
git add tools/upgrade
git commit -m "upgrade tooling: vendored data generator run from our own launcher"
```

---

### Task 3: State, gates, hard-stop permissions and the CLI shell

**Files:**
- Create: `tools/upgrade/cli.js`, `tools/upgrade/lib/state.js`, `tools/upgrade/lib/gate.js`, `tools/upgrade/lib/stages/status.js`, `.claude/settings.json`
- Test: `tools/upgrade/test/state.test.js`, `tools/upgrade/test/settings.test.js`

**Interfaces:**
- Consumes: `workspace` (Task 1).
- Produces:
  - `loadState(ver) -> State` where `State = {version, stages: {[name]: {ok: boolean, at: string, details: object, override?: {by: 'human', at, reason}}}, shas?: {[repo]: string}}`.
  - `recordStage(ver, name, ok, details) -> State` (replaces any earlier entry for `name`).
  - `requireStages(ver, names: string[], {force}) -> void`; throws `GateError` naming the first unmet stage unless `force` was confirmed.
  - `confirmOverride(stage, reason, {stdin = process.stdin, stdout = process.stdout}) -> Promise<void>`; rejects with `GateError('override needs an interactive terminal')` when `!stdin.isTTY`; otherwise needs the exact line `override <stage>`.
  - `cli.js`: `node tools/upgrade/cli.js <stage> --from <old> --to <new> [--force --reason <text>]`; stage modules export `{name, requires: string[], run(ctx) -> Promise<{ok, details}>}`; `ctx = {from, to, ws, state, log}`. Exit code 0 on ok, 1 on a failed gate or stage.

- [ ] **Step 1: Write the failing tests**

```text
it('requireStages throws naming the unmet stage', () => { /* fetch failed */ assert.throws(() => requireStages(v, ['doctor', 'fetch']), /fetch/) })
it('a failed re-run replaces a passed entry', ...)
it('confirmOverride refuses without a TTY', async () => assert.rejects(confirmOverride('fetch', 'x', { stdin: { isTTY: false } }), /interactive terminal/))
it('confirmOverride needs the exact phrase', ...) // fake TTY stream sending 'yes' -> rejects; 'override fetch' -> resolves
it('settings.json denies force, state edits and merges', () => {
  const deny = require('../../../.claude/settings.json').permissions.deny
  for (const r of ['Bash(node tools/upgrade/cli.js:*--force*)', 'Bash(gh pr merge:*)', 'Edit(**/mc-upgrade/work/**/state.json)', 'Write(**/mc-upgrade/work/**/state.json)', 'Bash(*state.json*)']) assert.ok(deny.includes(r), r)
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx mocha tools/upgrade/test/state.test.js tools/upgrade/test/settings.test.js`

- [ ] **Step 3: Implement `state.js`, `gate.js`, `cli.js`, `status` stage; write `.claude/settings.json`**

Use the `update-config` skill to write the permission rules, and confirm each rule's syntax against current Claude Code docs; if a pattern in the test is not valid syntax, change test and file together to the valid form that denies the same thing. `status` prints each stage, ok/failed, any override, and the open worklist count (`worklist.js` comes in Task 5; until then print `n/a`).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx mocha tools/upgrade/test && npx standard tools/upgrade`

- [ ] **Step 5: Commit**

```bash
git add tools/upgrade .claude/settings.json
git commit -m "upgrade tooling: gated CLI with human-only overrides"
```

---

### Task 4: `doctor` and `fetch` stages, client decompile

**Files:**
- Create: `tools/upgrade/lib/stages/doctor.js`, `tools/upgrade/lib/stages/fetch.js`, `tools/upgrade/lib/decompile.js`
- Test: `tools/upgrade/test/doctor.test.js`, `tools/upgrade/test/fetch.acceptance.test.js`

**Interfaces:**
- Consumes: Task 1 helpers; `fetchClient` (Task 2); `recordStage` (Task 3).
- Produces:
  - `doctor`: `requires: []`. Checks node ≥ 22, git, `gh auth status`, `findJdk(javaVersion.majorVersion of --to)`, both versions in the manifest; clones missing workspace repos from `MCCitiesNetwork/<repo>` with `-c core.autocrlf=false`; creates branch `pc<to>-fixes` in each from `origin/master` if absent. `details: {jdk, repos: {[name]: {branch, sha}}}`.
  - `fetch`: `requires: ['doctor']`. For `from` and `to` into `work/<ver>/`: `server.jar` (sha1), `server/classes/` (bundled jar from `META-INF/versions/<ver>/` extracted with the JDK's `jar`), `reports/` (`java -DbundlerMainClass=net.minecraft.data.Main -jar server.jar --reports --output <dir>`); for `to` only: client jar and libraries (Task 2's `fetchClient`) and `client-src/client/` (decompiled).
  - `decompile(jdk, jar: string, outDir: string) -> Promise<void>` (Vineflower 1.12.0 from `cache/`, `-dgs=1`).

- [ ] **Step 1: Write the failing tests**

```text
it('doctor fails on an unknown version with nearby ids', async () => {
  const r = await doctor.run(ctxWith({ to: '26.9' }, { manifest: fakeManifest }))
  assert.strictEqual(r.ok, false); assert.match(r.details.error, /26\.9.*26\.3/s)
})
it('doctor fails naming the missing JDK major', ...)
// acceptance: fetch 26.1 and 26.3; assert server/classes/net/minecraft/network/protocol/game exists,
// reports/registries.json exists, client-src/client/net/minecraft/client/Minecraft.java exists
```

- [ ] **Step 2: Run them to verify they fail; implement; run them to verify they pass**

Run: `npx mocha tools/upgrade/test/doctor.test.js` then `MC_UPGRADE_ACCEPTANCE=1 npx mocha tools/upgrade/test/fetch.acceptance.test.js`

- [ ] **Step 3: Check the decompiled sources feed the entity metadata extractor**

Acceptance test: copy `work/26.3/client-src/client` to a temp `mcsrc-26.3/client`, run `extractPcEntityMetadata('26.3', '26.3', { write: false, cloneIfMissing: false })` from `repos/node-minecraft-data/minecraft-data/tools/js` with that dir in place, and assert its `metadataKeys` per entity equal the committed `data/pc/26.3/entities.json`. If the regexes do not match Vineflower's output, adjust the decompile options first, the extractor second.

- [ ] **Step 4: Commit**

```bash
git add tools/upgrade
git commit -m "upgrade tooling: doctor and fetch stages with local client decompile"
```

---

### Task 5: `diff` stage and the worklist

**Files:**
- Create: `tools/upgrade/lib/diff/ids.js`, `tools/upgrade/lib/diff/codecs.js`, `tools/upgrade/lib/diff/registries.js`, `tools/upgrade/lib/worklist.js`, `tools/upgrade/lib/stages/diff.js`
- Test: `tools/upgrade/test/worklist.test.js`, `tools/upgrade/test/registries.test.js`, `tools/upgrade/test/diff.acceptance.test.js`

Port from `../prismarine-26.3/tools/`: `cmp-ids.js` and `check-ids.js` into `ids.js`; `diff-codecs.js` into `codecs.js`; the `mergeEnum` comparison in `patch-26.3-slice0.js` into `registries.js` (report only, no patching); `component-codecs.js` into `codecs.js` for data component detail.

**Interfaces:**
- Consumes: `fetch` outputs; `proto.yml` at `repos/data/minecraft-data/data/pc/latest/proto.yml`.
- Produces:
  - `packetOrder(classesDir, javap) -> {[phaseDirection]: string[]}` (Mojang class names in registration order); `compareIds(order, protoYmlText) -> {added: [], removed: [], moved: [], mismatched: []}` using `# MC:` comments.
  - `diffCodecs(oldClasses, newClasses, javap, outDir) -> {added: string[], removed: string[], changed: string[]}`, writing `<class>.old.txt` / `.new.txt` per changed class.
  - `compareEnum(protoYmlText, headerAnchor, registryIds: string[], renames) -> {missing: string[], extra: string[], reordered: boolean}`; the registries checked: `minecraft:particle_type`, `minecraft:command_argument_type`, `minecraft:data_component_type`.
  - `writeWorklist(file, sections: Array<{title, items: Array<{text, ref?}>}>)`, `countOpen(file) -> {open, done}`; checkbox lines `- [ ] text`.
  - `diff` stage: `requires: ['fetch']`; writes `work/<to>/worklist.md` with sections Packets, Codecs, Registries, Behaviour; `ok` when every comparison ran.
  - `BEHAVIOUR_CHECKS` (fixed list in `worklist.js`): player action enum (`ServerboundPlayerActionPacket.java`), teleport handling (`ClientPacketListener.handleMovePlayer`), swing and attack (`Minecraft.startAttack`, `continueAttack`), movement validation (`ServerGamePacketListenerImpl.handleMovePlayer`), interact and use-item swings (`ServerGamePacketListenerImpl.handleUseItemOn`); each names the decompiled file path.

- [ ] **Step 1: Write the failing unit tests**

```text
it('countOpen counts open and done boxes', ...) // '- [ ] a\n- [x] b\n- [ ] c' -> {open: 2, done: 1}
it('compareEnum reports a missing entry and a reorder', ...)
```

- [ ] **Step 2: Run them to verify they fail; implement; run them to verify they pass**

- [ ] **Step 3: Write and run the 26.1 -> 26.3 acceptance test**

```js
// against fetch outputs for 26.1 and 26.3, and the pre-26.3-work proto.yml:
// git -C repos/data show 6e905d33^1:minecraft-data/data/pc/latest/proto.yml
assert.strictEqual(codecs.changed.length, 128); assert.strictEqual(codecs.added.length, 80)
assert.strictEqual(ids.added.length, 5)
```

`6e905d33` is the merge of node-minecraft-data PR #1; its first parent is master before the 26.3 work. Expected numbers come from the 26.3 round (`codec-diff-26.1-26.3/REPORT.txt`: 563 old, 626 new, 80 added; `changed.txt`: 128).

Run: `MC_UPGRADE_ACCEPTANCE=1 npx mocha tools/upgrade/test/diff.acceptance.test.js`

- [ ] **Step 4: Commit**

```bash
git add tools/upgrade
git commit -m "upgrade tooling: diff stage and worklist"
```

---

### Task 6: `extract` and `data` stages

**Files:**
- Create: `tools/upgrade/lib/stages/extract.js`, `tools/upgrade/lib/stages/data.js`, `tools/upgrade/lib/upstream.js`, `tools/upgrade/lib/check-ids.js`
- Test: `tools/upgrade/test/check-ids.test.js`, `tools/upgrade/test/data.acceptance.test.js`

**Interfaces:**
- Consumes: `buildExtractor`, `runExtractor`, `compareDataDirs`, `GENERATED_FILES` (Task 2); fetch outputs (Task 4); `writeWorklist` (Task 5).
- Produces:
  - `extract`: `requires: ['fetch']`; builds and runs the extractor into `work/<to>/extracted/`; on a javac failure records `ok: false` with the errors and appends a worklist item "port the extractor sources to <to>".
  - `findUpstreamArtifact(ver) -> Promise<{runId, name} | null>` (searches PrismarineJS/minecraft-data-generator workflow runs for an artifact named `data-<ver>`); `downloadUpstream(ver, dir) -> Promise<string | null>`.
  - `checkIds(dataDir, reportsDir) -> Array<string>` (problems): block, item, entity_type, particle_type and sound_event ids against `registries.json`; every block's state range and default state against `blocks.json`.
  - `data`: `requires: ['fetch', 'extract']` unless an upstream artifact exists, then `['fetch']`. Picks upstream if present else `extracted/`; when both exist, records `compareDataDirs` results in `details.upstreamVsLocal`. Copies the 16 files into `data/pc/<to>/`, sets their `dataPaths.json` entries to `pc/<to>` (port of `handleMcpcGeneratedArtifacts.js` lines 52-68), removes `supportedItems` and `rarity` from enchantments the way the 26.3 round did, runs `extractPcEntityMetadata` on `client-src`, then `checkIds`. `ok` when `checkIds` returns no problems.

- [ ] **Step 1: Write the failing unit test for `checkIds`**

```text
it('reports a block whose state range differs from blocks.json', ...) // fixture with one block, minStateId off by one -> one problem naming the block
```

- [ ] **Step 2: Run it to verify it fails; implement; run it to verify it passes**

- [ ] **Step 3: Write and run the 26.3 acceptance test**

`data` for 26.3 on a scratch copy of node-minecraft-data: `checkIds` returns `[]`, and the resulting `data/pc/26.3/*.json` equal the committed ones (`compareDataDirs`).

Run: `MC_UPGRADE_ACCEPTANCE=1 npx mocha tools/upgrade/test/data.acceptance.test.js`

- [ ] **Step 4: Commit**

```bash
git add tools/upgrade
git commit -m "upgrade tooling: extract and data stages"
```

---

### Task 7: `verify` stage

**Files:**
- Create: `tools/upgrade/lib/stages/verify.js`, `tools/upgrade/lib/suites.js`
- Test: `tools/upgrade/test/verify.test.js`

**Interfaces:**
- Consumes: `run`, `findJdk`, `workspace`, `recordStage`.
- Produces:
  - `SUITES(ctx) -> Array<{name, cwd, cmd, args, env?, counts: (stdout) -> {passing, failing, pending}}>`, in order: data build + `tools/js` tests; node-minecraft-data mocha; protocol `standard` + `mocha --recursive --exit -g "<to>v"`; chunk mocha; mineflayer `standard`, `mocha test/internalTest.js`, `npm run mocha_test -- -g "<to>v"` with `JAVA_HOME` set.
  - `linkLocal(ctx) -> Promise<void>`: `npm install --no-save --install-links <paths>` in mineflayer (data, protocol, chunk) and in protocol (data).
  - `verify`: `requires: ['data']`; refuses if any workspace repo or mineflayer has uncommitted changes (names the repo); runs every suite even after a failure; `ok` only if all pass; `details: {suites: [{name, ok, passing, failing, pending}]}`; records `state.shas` for the four repos.

- [ ] **Step 1: Write the failing tests**

```text
it('fails when any suite fails and still runs the rest', ...)  // three fake suites, the second exits 1 -> ok false, all three in details
it('refuses a repo with uncommitted changes, naming it', ...)  // temp git repo with a modified file
it('records the four repos commit SHAs on success', ...)
```

- [ ] **Step 2: Run them to verify they fail; implement; run them to verify they pass**

Run: `npx mocha tools/upgrade/test/verify.test.js`

- [ ] **Step 3: Commit**

```bash
git add tools/upgrade
git commit -m "upgrade tooling: verify stage against the local clones"
```

---

### Task 8: `release` stage

**Files:**
- Create: `tools/upgrade/lib/stages/release.js`
- Test: `tools/upgrade/test/release.test.js`

**Interfaces:**
- Consumes: `loadState`, `state.shas` (Task 7).
- Produces: `release`: `requires: ['verify']`. Refuses when any repo's HEAD differs from `state.shas` or has uncommitted changes, naming the repo and sending the user back to `verify`. Otherwise prints, in order: push each `pc<to>-fixes` branch; `gh pr create --repo MCCitiesNetwork/<repo>` per repo; merge order node-minecraft-data, node-minecraft-protocol and prismarine-chunk (any order between the last two), then switch mineflayer's three fork dependencies to `#master`, push, wait for CI, merge mineflayer; each merge marked "a person runs this" with `--merge` (merge commits keep pinned SHAs valid). Never runs a push or merge itself.

- [ ] **Step 1: Write the failing tests**

```text
it('refuses after a new commit in any repo, naming it', ...)
it('prints merges as human steps with --merge', ...) // output includes 'gh pr merge 1 --repo MCCitiesNetwork/node-minecraft-data --merge' under a 'a person runs this' marker
```

- [ ] **Step 2: Run them to verify they fail; implement; run them to verify they pass**

- [ ] **Step 3: Commit**

```bash
git add tools/upgrade
git commit -m "upgrade tooling: release stage"
```

---

### Task 9: Runbook, skill and 26.3 history

**Files:**
- Create: `docs/upgrading.md`, `.claude/skills/mc-upgrade/SKILL.md`, `tools/upgrade/history/26.3/README.md` (change table), `tools/upgrade/history/26.3/patch-26.3-{ids,slice0,slice1,slice3}.js`, `tools/upgrade/history/26.3/{ids,component-order,particle_type,command_argument_type}-26.3.txt`
- Test: `npx standard-markdown docs/upgrading.md`

Contents fixed by the spec ("The skill and the runbook", "Reuse of the 26.3 tools"). The change table lists the 26.3 wire changes (BIT_SET as byte array, login onlineMode, SpawnInfo gamemode varint and optional previous gamemode, login success sessionId, team parameter order, advancement x/y, teleport_confirm with position, update_sign side order, dye_color serializer, teleport_randomly directional particles, 122 data components, ArmorTrimMaterial, Instrument durabilityDamage, PotDecorations, TagSlotDisplay IDSet, 128 particles with geyser data, 62 argument parsers, VecDelta movement, entity_look order, PositionPath, explosion playSound, world_particles order, animate ids, punch and swing_animation, the move-player-per-tick guard, the player action enum shift, server-side use swings, villager special price reset) and, per row, where the fix landed (data, protocol, chunk, mineflayer). The history scripts are copied unchanged with a header line saying they are one-offs kept as examples. `SKILL.md` frontmatter: `name: mc-upgrade`, `description:` "Use when upgrading the bot stack (minecraft-data, minecraft-protocol, prismarine-chunk, mineflayer) to a new Minecraft version".

- [ ] **Step 1: Write the three documents and copy the history files**
- [ ] **Step 2: Lint**

Run: `npx standard-markdown docs/upgrading.md && npx standard tools/upgrade`
Expected: no errors (history scripts excluded from lint in `package.json` `standard.ignore` if they do not pass as-is).

- [ ] **Step 3: Commit**

```bash
git add docs/upgrading.md .claude/skills tools/upgrade/history package.json
git commit -m "docs: upgrade runbook, agent skill and the 26.3 history"
```

---

### Task 10: End-to-end acceptance on 26.1 -> 26.3

- [ ] **Step 1: Run the stages in a fresh workspace**

Run: `MC_UPGRADE_HOME=<tmp> node tools/upgrade/cli.js doctor --from 26.1 --to 26.3`, then `fetch`, `diff`, `extract`, `data`, `verify`, `release`, `status`.
Expected: every stage ok; `data` reports no upstream-vs-local differences beyond `KNOWN_26_3_DIFFS`; `verify` counts match the 26.3 round (data tools 3315 passing; node-minecraft-data 910; mineflayer 26.3 external 118 passing, internal all versions 1657 passing); `release` prints the steps; `status` shows no overrides.

- [ ] **Step 2: Gate checks**

From Claude Code: `node tools/upgrade/cli.js release --from 26.1 --to 26.3 --force` is denied by permissions; from a non-TTY shell (`echo | node tools/upgrade/cli.js ... --force --reason x`) the override refuses. Make a commit in one workspace repo: `release` refuses naming it.

- [ ] **Step 3: Run the whole tooling test suite and lint, then commit any fixes**

Run: `npm run upgrade:test && MC_UPGRADE_ACCEPTANCE=1 npm run upgrade:test && npm run lint`
