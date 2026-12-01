# Releasing

Publishing is done by GitHub Actions ([`.github/workflows/release.yml`](../.github/workflows/release.yml))
when a tag `vX.Y.Z` matching `package.json` `version` is pushed.

## One-time setup

1. **Marketplace publisher** `mattiamalonni` must exist: https://marketplace.visualstudio.com/manage
   (sign in with the same Microsoft account used for Azure DevOps).
2. **Azure DevOps PAT** with _Organization: All accessible organizations_ and scope
   _Marketplace → Manage_. Check it locally (the token is read from the prompt, not stored):
   ```sh
   npx vsce verify-pat mattiamalonni
   ```
3. **GitHub secret** `VSCE_PAT`, either at repository level (current setup) or in the `marketplace`
   environment (_Settings → Environments_). Run this yourself; it prompts for the value:
   ```sh
   gh secret set VSCE_PAT --env marketplace --repo mattiamalonni/chat-for-opencode
   ```
   Optionally add _Required reviewers_ to the `marketplace` environment so every publish needs a click.

## Release

```sh
# 1. bump the version and add a "## X.Y.Z — date" section at the TOP of CHANGELOG.md
npm version X.Y.Z --no-git-tag-version   # replace X.Y.Z with the version you are releasing
git commit -am "Release X.Y.Z"
git push
# 2. tag → CI runs, then one .vsix per platform is published and a GitHub release is created
git tag vX.Y.Z
git push origin vX.Y.Z
#    If the release ships something people would not find on their own, add it to WHATS_NEW in
#    src/shared/whatsNew.ts with `since` set to X.Y.Z (and its title/detail in strings.ts): the
#    "What's new" card shows entries whose `since` is above the last version a user dismissed.
# 3. ONLY AFTER the Release workflow finishes: drop the oldest section from CHANGELOG.md
#    (keep the recent ones) and update the version in the "Older releases" pointer.
```

Do step 3 only after the workflow completes: it extracts the release notes from this file at tag time.

`Actions → Release → Run workflow` with _dry-run_ checked builds and uploads the `.vsix` artifacts
(one per platform) without publishing. To publish manually (without a tag), uncheck _dry-run_ and set **version** to the
exact `package.json` version: the workflow refuses to publish when it is missing or mismatched.
Every publish path is verified, and the `ci` job blocks on generated docs and links, lint, build,
unit tests, coverage thresholds, a high-severity production `npm audit`, VS Code integration and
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

Alpine packages reuse the Linux build of the same architecture: npm installs both the glibc and the
musl variants of each native module there, and the SDK bundle detects its libc at runtime.

Each package must pass `npm run verify:vsix`, which fails when a native module lacks the target's
binary or ships another platform's, and `npm run smoke:host`, which starts the embedded OpenCode host
(and a pty) from the unpacked package; Alpine packages run it inside `node:24-alpine`. 32-bit ARM and
VS Code for the Web have no package and cannot install the extension. To build the package for your own machine:

```sh
npx vsce package --target "$(node -p "process.platform + '-' + process.arch")"
```

## Notes

- `CHANGELOG.md` keeps only the recent releases (step 3 above is not optional — without it the
  file grows again). Older notes are not deleted: they were published as
  [GitHub Releases](https://github.com/mattiamalonni/chat-for-opencode/releases) from this file at
  tag time. The release workflow extracts the notes from the `## X.Y.Z — date` section of the version
  being published, so that section must exist before you tag.
- The Marketplace requires both the extension `name` and the `displayName` to be unique across
  **all** publishers (`opencode-chat` and "OpenCode Chat" were already taken). Check before renaming:
  search https://marketplace.visualstudio.com/ for the exact name.
