# Isolated M2 Host verification

Use Windows Node 24 in Git Bash at the seam root with workspace dependencies installed. Point PORTABLE at a trusted unsigned candidate containing desktop, host.mjs, profile.mjs and the migrated preset plugins. The staging script uses the lockfile's @electron/asar 3.4.1 layout. It compiles the session, goal and job tool packages only. It writes a new archive and copies the matching unpacked tree under a fresh node_modules/.m2-* directory. Existing archive entries are redirected by offset, leaving old bytes unreferenced. Use the ASAR reader to inspect active entries. A text search of raw bytes can find obsolete code.

~~~sh
export PATH="/c/Users/localhost/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:$PATH"
node node_modules/tsx/dist/cli.mjs scripts/gen-persistence-catalog.ts --check
DSH_TEST_XMAKE=1 node node_modules/vitest/vitest.mjs run packages/goal packages/core/session/tests packages/jobs/tool-jobs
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
| Pre-receipt-fix archive | 201516ad8aa48cc69a2bbef245ee4754d6bfe91f43f74eb05fe3e616fb4f8785 |
| Pre-receipt-fix driver entry | bcbbd0889885294cd5424c658788b724584e059af678f7310bf72fd051023f5b |
| Goal tool entry | cbcb8a13ea02cc2ad77d6f15461da5d9134a30c36e7173f5b30e20911e7fe3a1 |
| Session entry | d023d3eff9777bb879a837aadcaace5a128e277bec6d288e679fa1b4d2665a11 |

| Boot | Wait tool available | Requests | Rounds | Wait records | Wake records |
| --- | --- | --- | --- | --- | --- |
| 1 | yes | 0 | 0 | 1 | 0 |
| 2 | yes | 1 | 1 | 1 | 1 |

Older readers cannot restore sessions containing the two new required events. Keep the matching session reader with these goal packages. This archive is for isolated unsigned testing only.

## Codex App Server wait receipt regression

Use the original input archive listed above for staging. Use the frozen pre-fix portable candidate as FROZEN for both checks. Each check creates its own TEMP profile and configures the real Codex plugin and App Server to use a local Responses endpoint. The endpoint issues one update_goal wait call for an owned background job, acknowledges its result, then answers the resumed goal round. The probe releases the job after the waiting turn ends and a 400 ms quiet interval.

~~~sh
tests=packages/goal/goal-round-driver/tests
node "$tests/check-host.mjs" "${FROZEN:?}" "$FROZEN/desktop/resources/app.asar" 201516ad8aa48cc69a2bbef245ee4754d6bfe91f43f74eb05fe3e616fb4f8785 --codex --expect-orphan
node "$tests/check-host.mjs" "$FROZEN" "${ARCHIVE:?}" "${SHA256:?}" --codex
~~~

The frozen Host logged a successful DSH result but ended the turn as blocked before Codex received it. The next turn failed receipt verification. Allowing one receipt step alone exposed two competing continuations from the job controller and goal driver. The corrected driver claims only the registered jobs. The job controller still persists settlements, leaves output available and notifies normally for unrelated jobs and remaining jobs after an any-match wake.

| Corrected artifact | SHA-256 |
| --- | --- |
| Archive | e7a9ab9976ce263b085ddcbb6484425460da8aec6d905d40c2b417ac792ef949 |
| Driver entry | 24f595414721449b66f089ac90a032743d71db423054a100548f20711d1fba01 |
| Job tool entry | 4fd9d2892dd08113e01fb1331e175aed72270cbfb5ef89fd70c6a904f5fc740e |

The two corrected turns completed on one thread. The first comprised two steps, including one receipt handoff. One settlement caused one wake. The three Responses inputs contained zero, one and one matching results respectively. The last input retained the prior result in history. No tool was re-executed. The driver grants at most one additional empty step per turn for the matching Codex wait. A provider issuing further tool calls instead of finishing on that step still requires receipt reconciliation.
