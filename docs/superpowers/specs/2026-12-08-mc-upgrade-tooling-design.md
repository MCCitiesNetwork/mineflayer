# Minecraft version upgrade tooling: design

Date: 2026-12-08. Status: draft for approval (revised with the user's answers).

## Intent

MCN runs one Minecraft version at a time (26.3 today) on Paper, with plugwright e2e tests driving
mineflayer bots. Every Minecraft release means upgrading the bot stack: minecraft-data,
minecraft-protocol, prismarine-chunk and mineflayer, all hard-forked under MCCitiesNetwork. The 26.3
upgrade was done by hand with one-off scripts in an unversioned folder (`prismarine-26.3/tools/`).
This project turns it into a documented, repeatable process that an agent (Claude Code) can drive,
with scripts doing the mechanical work and enforcing the checks, so the next upgrade (26.4) is
mostly a guided run rather than a rediscovery.

The user also wants the process self-sufficient: able to finish an upgrade from Mojang's own
downloads when upstream projects have not caught up, without forking more repos.

## Goals

- A runbook a person or agent can follow from "26.4 is out" to "merged on the four MCN forks".
- A CLI that does every mechanical step: fetch the jars, diff them, produce a worklist, produce the
  registry data, verify, and print the release steps.
- Hard-stop gates: each stage records pass or fail, later stages refuse to run after a failure,
  nothing passes silently, and only a person can override a gate or merge.
- Self-sufficiency: registry data and client sources can be produced locally from Mojang's jars,
  with no dependency on PrismarineJS/minecraft-data-generator or extremeheat/extracted_minecraft_data
  having the new version.
- A Claude Code skill that loads when an agent works on an upgrade and points it at the runbook.
- The 26.3 knowledge kept: the change table, the patch scripts as worked examples, the gotchas.

## Non-goals

- plugwright and the Paper server. Done means merged on the four MCN forks
  (node-minecraft-data, node-minecraft-protocol, prismarine-chunk, mineflayer).
- Detecting new releases automatically (the cron workflow). The CLI's first stages are what that
  workflow would call later.
- Merging without a person. (Pushing work branches to the MCN forks and opening PRs there is
  allowed, as in the 26.3 round.)
- Repo consolidation (the monorepo plan). The tooling must survive it, not do it.
- Forking the generator or the decompiled-sources repo. What we need from the generator is
  vendored (it is MIT-licensed), not forked.
- Bedrock, and changes to multi-version support.

## Anti-goals

- A green run that did not check anything: a stage that cannot run its checks fails, it does not
  skip.
- Scripts that hide errors (the 26.3 run lost a SyntaxError to a grep filter).
- Automating the judgement steps with heuristics that guess layouts. The agent edits; the tools
  find the work and check the result.
- An agent able to override its own gates.

## Constraints

- Hosts: Windows with Git Bash (this machine) and Linux (CI, later). Node for every script; Java
  is called by absolute path; no bash-only features in scripts.
- Java version comes from Mojang's version JSON (`javaVersion.majorVersion`; 26.3 needs 25). The
  machine's default `java` may be older.
- Inputs: Mojang's version manifest, version JSON, server jar, client jar and the client's library
  jars; Vineflower (decompiler) from Maven Central, pinned by version and checksum. Upstream
  generator artifacts are used when they exist, never required.
- 26.x jars are unobfuscated, so vendored Java compiles against them with real names and
  `javap` output is readable. (If Mojang ever obfuscates again, the extractor approach needs
  mappings; out of scope.)
- Pushing and opening PRs on MCN forks is allowed; anything against PrismarineJS needs asking.
  Force-push is blocked by the local permission rules.

## Approaches

### The process (decided)

1. **Local CLI and skill, agent-driven (chosen).** A person or agent runs the stages on a
   workstation; the agent does the judgement steps between them. A CI trigger can wrap the first
   stages later.
2. CI-triggered pipeline: deferred; reuses everything from 1.
3. Docs only: no gates, and the 26.3 mistakes were all gate failures.

### The local data fallback (builder's pick; check it)

1. **Vendor the generator's per-version Java sources and run them without Fabric (chosen).**
   Copy the generator's latest `mc/<version>` sources into our repo; compile them with `javac`
   against the client jar and its libraries; run them from a small launcher of our own that does
   what the generator's three mixins do (accept the EULA, enable the experimental datapacks, run the
   generators once the dedicated server is ready). Needs only a JDK. Each upgrade, the agent copies
   the sources forward and fixes compile errors, which name the real classes.
2. Run the generator's own Gradle/Fabric build locally, adding the new version's folder ourselves.
   Proven code path, but it needs Gradle, Fabric's toolchain and a Fabric release for the new
   version, which is another upstream that can lag.
3. Write our own extractor from scratch. Most control, most work, and no oracle to match.

Option 1 carries one risk: starting the dedicated server from our own launcher and getting a hook
once it is ready, without mixins. The plan starts with a spike that proves it on 26.3. If the spike
fails, fall back to option 2.

Client sources: decompile Mojang's client jar with Vineflower. This replaces
extracted_minecraft_data for both uses (the entity metadata extractor, and reading client behaviour).

## Design

### Where it lives

In the MCN mineflayer repo, which consumes every fork and runs the end-to-end suite. No new repo.

    mineflayer/
      docs/upgrading.md                 runbook
      tools/upgrade/
        cli.js                          entry point: node tools/upgrade/cli.js <stage> ...
        lib/                            stage implementations and shared helpers
        extractor/                      vendored generator sources (current version only), our
                                        launcher, attribution and the MIT licence
        history/26.3/                   change table, the four patch scripts, reference lists
        test/                           acceptance tests
      .claude/skills/mc-upgrade/SKILL.md
      .claude/settings.json             the hard-stop permission rules

### Workspace

Outside git, at `$MC_UPGRADE_HOME` (default: a sibling folder `mc-upgrade` next to mineflayer):

    mc-upgrade/
      repos/node-minecraft-data  repos/node-minecraft-protocol  repos/prismarine-chunk
      cache/                    Vineflower, client libraries (by checksum)
      work/<version>/           server and client jars, extracted classes, vanilla reports,
                                decompiled client sources, extractor output, upstream artifacts
                                (if any), diffs, worklist.md, state.json

Data is edited in node-minecraft-data's vendored `minecraft-data/` folder. Its build reproduces the
committed data byte for byte and its 3315 tests pass, so the separate upstream clone and the
format-patch replay from the 26.3 round are retired.

### Stages

`node tools/upgrade/cli.js <stage> --from <old> --to <new>`. Each stage writes its outputs and its
gate result to `work/<new>/state.json`. A stage refuses to start if a stage it depends on has not
passed.

| Stage | Does | Gate |
|---|---|---|
| `doctor` | Checks node, git, gh auth, a JDK matching the version JSON, the workspace clones; creates or updates them and the `pc<ver>` branches | every prerequisite present |
| `fetch` | Downloads both versions' server and client jars and the client libraries (sha1 checked), unpacks the bundled server jar, extracts classes, runs the vanilla data generator (`--reports`), decompiles the new client jar | files present, checksums match, decompile complete |
| `diff` | Packet ids: registration order per phase and direction vs proto.yml. Codecs: changed, added and removed STREAM_CODEC classes. Registries: proto.yml enums (particles, argument parsers, data components, ...) vs the vanilla registry order. Writes `worklist.md` | runs complete; findings are the output, not a failure |
| `extract` | Builds and runs the local extractor for the new version, writing the 16 data files the generator makes | the extractor ran and wrote all 16 files |
| `data` | Uses the upstream generator artifact if one exists, otherwise the `extract` output; when both exist, compares them and reports differences. Applies the files the way upstream's helper-bot does, runs the entity metadata extractor on the decompiled sources, checks block, item, entity, particle and sound ids and block states against the vanilla reports | ids and states match the reports; any upstream/local difference is listed for review |
| (agent) | Works through `worklist.md`: proto.yml layouts, features.json, mineflayer behaviour, reading bytecode and decompiled client sources | the `verify` stage |
| `verify` | Tests the local work, not what is on GitHub: installs the workspace clones into mineflayer and minecraft-protocol as local packages (no save), then in order: data build and tests; protocol lint, packet tests and client test for the new version; chunk tests; mineflayer lint, internal tests on all versions, external tests on the new version | every suite passes; records each repo's commit SHA and each suite's counts |
| `release` | Refuses unless `verify` passed for the repos' current commits. Prints the ordered release steps (push, PRs, CI, merge order, the dependency switch to `#master`) with the exact commands | none: it prints; a person merges |
| `status` | Shows each stage's result, any recorded overrides, and what is left on the worklist | none |

When the extractor's sources do not compile for a new version, `extract` fails with the compiler
errors and the worklist gains an item to port them. Porting is agent work, checked by `extract`
passing and by `data`'s id checks.

### Hard stop

The agent runs the CLI, so the gates are enforced outside its reach:

- Overrides need a person: `--force` asks for a typed confirmation on an interactive terminal and
  refuses when there is none. Claude Code's shell has no terminal, so the agent cannot force a
  gate. Every override is recorded in `state.json` and shown by `status`.
- `.claude/settings.json` in mineflayer denies the agent: running the CLI with `--force`, editing
  or writing `state.json` in the workspace, and `gh pr merge`. A person merges.
- `release` trusts `state.json` only for the commit SHAs it recorded; any later commit in any of
  the four repos sends it back to `verify`.

### The worklist

Generated by `diff`, one checkbox per item, grouped:

- new, removed and moved packets, with the Mojang class and the proto.yml name (from its
  `# MC:` comments);
- changed codec classes, each with its old and new bytecode dump and, where a `# MC:` comment
  maps it, the proto.yml type or packet to review;
- registry enums out of order or missing entries;
- extractor sources that need porting, when `extract` fails;
- a fixed behaviour checklist for client changes that do not show in codecs: action enums
  (`ServerboundPlayerActionPacket.Action` gained an entry in 26.3), teleport handling, swing and
  attack, movement validation. Each item names the decompiled client files to read.

The agent ticks items off in the file; `status` counts what is left.

### The skill and the runbook

`SKILL.md` is short: when it applies (any Minecraft version upgrade of the bot stack), the stage
order, the rules (never override a gate; never merge; read the decompiled client sources rather
than inferring behaviour from test failures; check upstream before writing a fix), and a pointer to
`docs/upgrading.md`.

`docs/upgrading.md` holds the detail: the stages, how to read `javap` output for codec layout
(STREAM_CODEC composites, BootstrapMethods getter order), proto.yml and protodef idioms and limits
(array counts cannot reference a field; an anonymous named container does not merge), where
version behaviour goes (features.json, kept sorted), porting the extractor, and the gotchas from
26.3:

- autocrlf in data clones; CRLF reorders entity metadata keys;
- commit proto.yml edits promptly;
- a fork's own package.json must depend on the MCN data fork (mineflayer's overrides do not reach
  the fork's CI);
- upstream scaffold commits add CI steps that swap in PrismarineJS data; remove them;
- new forks need Actions enabled before CI runs;
- merge with merge commits so pinned SHAs stay valid;
- run tests with the Java the version needs.

### Reuse of the 26.3 tools

- `diff-codecs.js`, `cmp-ids.js`, `check-ids.js`, `component-codecs.js`: generalized into the
  `diff` stage.
- The `mergeEnum` logic from `patch-26.3-slice0.js`: the registry part of `diff`.
- `roundtrip-26.3.js`: replaced by minecraft-protocol's packet tests in `verify`, which cover every
  packet for the version.
- The four patch scripts and the 26.3 change table: kept in `history/26.3/` as worked examples.

### Acceptance

- Running `fetch`, `diff` and `data` for 26.1 -> 26.3 reproduces the 26.3 findings: the 5 new
  packets, the 128 changed codec classes, the enum changes, and ids matching the reports.
- `extract` on 26.3 reproduces the upstream generator's 26.3 artifacts for all 16 files; any
  difference is explained and listed.
- The entity metadata extractor on our decompiled 26.3 client sources reproduces the committed
  26.3 `metadataKeys`.
- `verify` on the current MCN masters passes and reports the same counts as the 26.3 round.
- A failure injected into one suite makes `verify` fail and makes `release` refuse; `--force` from
  a non-interactive shell refuses.

## Builder's calls (made during review; check these)

- `verify` links the local clones (temporary local installs) rather than requiring a push per
  iteration.
- The local data fallback is option 1 (vendored sources, our own launcher), proven by a spike
  first, with option 2 as the fallback if the spike fails.
- Upstream artifacts win over the local extractor when both exist (the extractor is the fallback);
  differences are listed for review either way.

## Build order

1. The spike: run the vendored 26.3 generator sources from our own launcher and compare with the
   upstream 26.3 artifacts. It decides option 1 or 2.
2. The CLI, gates, runbook and skill with `data` on upstream artifacts (useful on its own).
3. `extract`, the client decompile, and wiring both into `data`.

## Left to the builder

- Module layout inside `tools/upgrade/lib`, output formats, CLI flag names.
- How `data` finds the right generator run (by branch name or run title).
- Whether `verify` runs suites in parallel.
- How the launcher hooks the server being ready.
