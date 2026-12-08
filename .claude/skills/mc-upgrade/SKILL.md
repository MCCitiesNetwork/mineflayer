---
name: mc-upgrade
description: Use when upgrading the bot stack (minecraft-data, minecraft-protocol, prismarine-chunk, mineflayer) to a new Minecraft version
---

# Upgrading the bot stack

Applies to any Minecraft version upgrade of node-minecraft-data, node-minecraft-protocol,
prismarine-chunk and mineflayer (the MCCitiesNetwork forks). The detail is in
`docs/upgrading.md`; read it before starting.

## Stage order

```sh
node tools/upgrade/cli.js <stage> --from <old> --to <new>
```

1. `doctor`, `fetch`, `diff`, `extract`, `data`
2. Work through `work/<new>/worklist.md` (in `$MC_UPGRADE_HOME`, default `../mc-upgrade`),
   committing as you go in the workspace clones and in mineflayer
3. `verify` until it passes
4. `release`, and hand its printed steps to a person
5. `status` at any point

A failed stage says what to fix. Fix it and run the stage again.

## Rules

- Never override a gate. `--force` is for a person; you cannot and must not try to get around it,
  nor edit `state.json`.
- Never merge a PR. Pushing branches and opening PRs in the MCN forks is fine; anything against
  upstream PrismarineJS needs asking first, and so does forking a new repo.
- Read the decompiled client sources (`work/<new>/client-src/client/`) and the jar's bytecode to
  learn what vanilla does. Do not infer behaviour from test failures.
- Check upstream PrismarineJS master before writing a fix; it may already be there.
- Version-specific behaviour goes through minecraft-data's `features.json`, kept sorted.
- Commit proto.yml edits promptly, together with the regenerated `protocol.json`.
- Run tests with the Java the new version needs.
