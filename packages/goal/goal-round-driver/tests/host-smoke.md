# Isolated M2 Host verification

Use Windows Node 24 in Git Bash at the seam root with workspace dependencies installed. Point PORTABLE at a trusted unsigned candidate containing desktop, host.mjs, profile.mjs and the migrated preset plugins. The staging script uses the lockfile's @electron/asar 3.4.1 layout. It compiles the session and goal packages only. It writes a new archive and copies the matching unpacked tree under a fresh node_modules/.m2-* directory. Existing archive entries are redirected by offset, leaving old bytes unreferenced. Use the ASAR reader to inspect active entries. A text search of raw bytes can find obsolete code.

~~~sh
export PATH="/c/Users/localhost/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:$PATH"
node node_modules/tsx/dist/cli.mjs scripts/gen-persistence-catalog.ts --check
DSH_TEST_XMAKE=1 node node_modules/vitest/vitest.mjs run packages/goal packages/core/session/tests
node packages/goal/goal-round-driver/tests/stage-host.mjs "${PORTABLE:?}"
# Set ARCHIVE and SHA256 to the printed target and sha256.
node packages/goal/goal-round-driver/tests/check-host.mjs "$PORTABLE" "${ARCHIVE:?}" "${SHA256:?}"
~~~

The check starts DesktopHostProcess with the candidate's executable and primary runtime, the new archive and a fresh system TEMP profile. The injected probe uses a local counting model. Boot one waits for a named missing tool. Boot two reads the same session, verifies disarmed startup, resumes explicitly and checks zero requests before tool recovery. It emits ten additional tool-change notifications. Both hosts stop before the script exits. No GUI or live profile is needed.

## Observed on Windows Node 24.22.3

The first attempt using only the two goal bundles reached the wait but failed to reopen the log with SessionFormatUnsupportedError. Regenerating the session vocabulary and bundling the new session reader fixed the failure. Two independent runs of stage-host produced the same output digest.

| Artifact | SHA-256 |
| --- | --- |
| Input archive | 23929a87d105812a8fd664d35df1f69365fcef0df26629fe643eeb18dd1f21a4 |
| M2 archive | 201516ad8aa48cc69a2bbef245ee4754d6bfe91f43f74eb05fe3e616fb4f8785 |
| Driver entry | bcbbd0889885294cd5424c658788b724584e059af678f7310bf72fd051023f5b |
| Goal tool entry | cbcb8a13ea02cc2ad77d6f15461da5d9134a30c36e7173f5b30e20911e7fe3a1 |
| Session entry | d023d3eff9777bb879a837aadcaace5a128e277bec6d288e679fa1b4d2665a11 |

| Boot | Wait tool available | Requests | Rounds | Wait records | Wake records |
| --- | --- | --- | --- | --- | --- |
| 1 | yes | 0 | 0 | 1 | 0 |
| 2 | yes | 1 | 1 | 1 | 1 |

Older readers cannot restore sessions containing the two new required events. Keep the matching session reader with these goal packages. This archive is for isolated unsigned testing only.
