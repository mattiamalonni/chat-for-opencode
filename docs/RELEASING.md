# Releasing

Publishing is done by GitHub Actions ([`.github/workflows/release.yml`](../.github/workflows/release.yml))
when a tag `vX.Y.Z` matching `package.json` `version` is pushed.

## One-time setup

1. **Marketplace publisher** `mattiamalonni` must exist: https://marketplace.visualstudio.com/manage
   (sign in with the same Microsoft account used for Azure DevOps).
2. **Trusted publishing policy**: in the publisher page open _Trusted Publishing_ and create a
   policy with repository owner `mattiamalonni`, repository `chat-for-opencode`, workflow
   `release.yml` and environment `marketplace`. The workflow then signs in with a short-lived GitHub
   OIDC token, so no Personal Access Token or secret is stored.
3. **GitHub environment** `marketplace` (_Settings → Environments_): limit deployments to the `main`
   branch and `v*.*.*` tags. Optionally add _Required reviewers_ so every publish needs a click.

4. **Open VSX** (optional; the registry of Cursor, Windsurf, VSCodium and others): sign in to https://open-vsx.org with
   GitHub, accept its publisher agreement, create the namespace `mattiamalonni` and a trusted publisher for this
   repository, workflow `release.yml` and environment `marketplace`. Then set the repository variable `OPEN_VSX` to
   `true` (_Settings → Secrets and variables → Actions → Variables_). Until then the job is skipped. It has never run:
   watch the first release.

## Release

Write the changes under `## Unreleased` at the top of `CHANGELOG.md` as you go. Then:

```sh
# 1. prepare: bump the version, date the Unreleased section and retire old sections
npm run release:prepare -- X.Y.Z   # replace X.Y.Z with the version you are releasing
git diff                           # review package.json, package-lock.json and CHANGELOG.md
# 2. commit and push the release
git commit -am "Release X.Y.Z"
git push
# 3. tag → CI runs, then one .vsix per platform is published and a GitHub release is created
git tag vX.Y.Z
git push origin vX.Y.Z
```

`release:prepare` turns `## Unreleased` into `## X.Y.Z — date` and keeps every released section
down to and including the **last minor released before it** (the newest earlier `X.Y.0`): releasing
0.6.2 keeps 0.6.2, 0.6.1 and 0.6.0; releasing 0.7.0 keeps 0.7.0 and the whole 0.6 line (see
[`scripts/changelog.mjs`](../scripts/changelog.mjs)). Older ones are removed and the "Older releases"
pointer names the oldest version still in the file. The clean-up is part of the release commit, so
nothing is left to do after the workflow. It stops without changing anything when `Unreleased` is
missing or empty, when the version is not newer than `package.json`, or when a section it would
retire has no `vX.Y.Z` tag (its notes would not be on GitHub Releases yet).

The "**User — …**" entries of the newest three sections are what users see in "What's New" after
updating, so write them for users; "**Internal — …**" entries are left out.

`Actions → Release → Run workflow` with _dry-run_ checked builds and uploads the `.vsix` artifacts
(one per platform) without publishing. To publish manually (without a tag), uncheck _dry-run_ and set **version** to the
exact `package.json` version: the workflow refuses to publish when it is missing or mismatched.
Every publish path is verified, and the `ci` job blocks on generated docs and links, lint, build,
unit tests, coverage thresholds, a critical-severity production `npm audit`, VS Code integration and
`.vsix` packaging.

## Platform packages

OpenCode loads native modules (pty, file watcher, file finder, iroh, ffi) from per-platform optional
npm packages, and `npm ci` installs only the variant of the machine it runs on. A single universal
VSIX would therefore carry the binaries of the CI runner only. The release workflow packages one VSIX
per target on a native runner and the Marketplace serves each user the matching one:

| Target         | Runner             |
| -------------- | ------------------ |
| `linux-x64`    | `ubuntu-latest`    |
| `alpine-x64`   | `ubuntu-latest`    |
| `linux-arm64`  | `ubuntu-24.04-arm` |
| `alpine-arm64` | `ubuntu-24.04-arm` |
| `darwin-arm64` | `macos-latest`     |
| `darwin-x64`   | `macos-15-intel`   |
| `win32-x64`    | `windows-latest`   |
| `win32-arm64`  | `windows-11-arm`   |

Alpine packages reuse the Linux build of the same architecture, packaged on the same glibc runner.
The lockfile records each native package's libc, so a plain `npm ci` there skips the musl variants:
the Alpine jobs run `npm ci --libc=musl` to get them, and the SDK bundle detects its libc at runtime.

Each package must pass `npm run verify:vsix`, which fails when a native module lacks the target's
binary or ships another platform's, and `npm run smoke:host`, which starts the embedded OpenCode host
(and a pty) from the unpacked package; Alpine packages run it inside `node:24-alpine`. 32-bit ARM and
VS Code for the Web have no package and cannot install the extension. To build the package for your own machine:

```sh
npx vsce package --target "$(node -p "process.platform + '-' + process.arch")"
```

## Notes

- `CHANGELOG.md` keeps only the recent releases; `release:prepare` retires the older ones in the
  release commit. Their notes are not lost: each was published as a
  [GitHub Release](https://github.com/mattiamalonni/chat-for-opencode/releases) from this file at
  tag time. The release workflow extracts the notes from the `## X.Y.Z — date` section of the version
  being published, so that section must exist before you tag (it is the newest one, never retired).
- The Marketplace requires both the extension `name` and the `displayName` to be unique across
  **all** publishers (`opencode-chat` and "OpenCode Chat" were already taken). Check before renaming:
  search https://marketplace.visualstudio.com/ for the exact name.
