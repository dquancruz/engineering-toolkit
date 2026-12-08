# Projects made with older versions

`test/upgrade.test.ts` uses these to check that the current `engkit` still works on a project created by an earlier release. **Do not edit them to make a test pass**: they are what users have on disk.

| Folder | Made with | Language and profiles |
|---|---|---|
| `0.6.0/` | `engineering-toolkit-0.6.0.tgz` | es; base, agent, legacy (sources at `legacy.sources`) |
| `0.10.0/` | `engineering-toolkit-0.10.0.tgz` | en; base, agent, rebuild with strangler and data; `ai`, `branch` and a secrets baseline |
| `0.12.0/` | package built from the commit f004dca | en; base, agent, rebuild with strangler and data; `ai`, `branch` and a secrets baseline |

`generate.sh` made them. To add a version, install its release tarball in an empty folder and run:

```bash
bash test/fixtures/upgrade/generate.sh <folder>/node_modules/.bin/engkit <new project folder> <version> <es|en>
```

Then copy the files that git tracks in that project (not `.git`). The `.ai` settings and the baseline entry are written by the script, because `engkit ai baseline add` only asks at a terminal.
