# VPS Validation Report — 2026-10-28

## 1. Purpose and scope

This report records a read-only health inspection of the Melbicom VPS hosting Quantivis and the attempted preparation of an isolated BaitQuest mission-validator test.

**Important:** The BaitQuest validator was **not built or executed** during this session. The checkout was blocked by GitHub SSH authentication on the VPS. No validator result should be inferred from this report.

## 2. VPS identity

- **Provider:** Melbicom VPS
- **Operating system:** Ubuntu 24.04.4 LTS (Noble Numbat)
- **Kernel:** Linux 6.8.0-138-generic, x86_64
- **CPU:** 2 vCPUs (Intel Xeon Platinum 8160 @ 2.10 GHz)
- **Public IPv4:** Confirmed by interface inspection and an external IP query; address intentionally redacted from this report.
- **IPv6:** Unassigned or unavailable during inspection.

The hostname and public IP are omitted from this repository report to reduce unnecessary infrastructure disclosure.

## 3. Host health

| Metric | Observed result |
|---|---|
| Load average | 0.75, 0.31, 0.10 |
| RAM | 3.8 GiB total; approximately 1.1 GiB used and 2.7 GiB available |
| Swap | 4.0 GiB total; approximately 112 MiB used |
| Root/home filesystem | 40 GiB total; 19 GiB used (49%); approximately 20 GiB available |
| Docker Engine | 29.7.2 |
| Docker daemon | Active and responding |
| Docker storage | overlayfs under /var/lib/docker |

These values are point-in-time observations, not continuous monitoring results. Capacity should be checked again immediately before building images or running other resource-intensive tasks.

## 4. Quantivis production baseline

- **Repository:** `aegisintellimited/quantivis`
- **Live directory:** The production checkout was inspected read-only; the full filesystem path is omitted here.
- **Branch:** `master`
- **Commit:** `8ed8c8db495162404dedfe9ebec34357b9247370`
- **Tag:** `v1.0.3`
- **Working tree:** No modified tracked files were reported. One untracked documentation-audit file was observed; its contents were not included in this report.
- **Application response:** The configured Quantivis HTTPS endpoint returned HTTP/2 200 OK.
- **Container status:** Caddy, frontend, backend and PostgreSQL containers were running. PostgreSQL reported healthy.
- **Before/after comparison:** The inspection reported no unexpected container restarts or changes in container start times.

This is a limited operational check. An HTTP 200 response and running containers do not, by themselves, establish full application correctness or security.

## 5. BaitQuest checkout

- **Repository:** `aegisintellimited/baitquest`
- **Intended isolated path:** `/home/oluleke/baitquest-test`
- **Pre-check:** The destination did not exist.
- **Result:** **BLOCKED**
- **Evidence:** The VPS clone attempt using the repository's SSH URL failed with `Permission denied (publickey)`.
- **Commit tested:** None. The expected revision at the time of planning was `573758890bf6981d19c7d58a1aa4c020af8a6923`, but this revision was not checked out or tested on the VPS during this session.

The authentication failure was not bypassed, and SSH credentials were not changed.

## 6. Validator build

**Status: BLOCKED / NOT TESTED**

The repository checkout failed, so the validator Dockerfile was unavailable in the isolated VPS test directory. No BaitQuest validator image was built. No production image or Compose project was modified.

## 7. Reference mission validation

| Mission | Result | Evidence |
|---|---|---|
| Spot the Bait | BLOCKED / NOT TESTED | Mission files unavailable because checkout failed; no exit code |
| Sort the Signals | BLOCKED / NOT TESTED | Mission files unavailable because checkout failed; no exit code |

Neither mission can be reported as valid or invalid based on this session.

## 8. Automated tests and CI

- **Local validator test suite:** BLOCKED / NOT TESTED. The test files were unavailable on the VPS because the checkout failed.
- **GitHub Actions:** UNCONFIRMED from the VPS. An unauthenticated request to the known workflow URL returned HTTP 404, consistent with the repository's private visibility. This does not prove that the workflow failed or passed.
- **Known workflow URL:** https://github.com/aegisintellimited/baitquest/actions/runs/40601025133

The workflow status must be checked using an authenticated GitHub session before it can be recorded as confirmed.

## 9. Safety verification

The session output reported:

- No intentional production configuration changes.
- No Quantivis container restarts or rebuilds.
- No inbound ports opened.
- No unexpected resource leaks observed.
- Existing production containers remained running, with the same start times as the baseline.

The validator itself did not run, so these findings concern the discovery phase only. They must not be interpreted as evidence that the validator works.

## 10. Outstanding issues and recommended next actions

### High priority — obtain least-privilege repository access

The VPS cannot clone BaitQuest using its current SSH credentials. Use an approved authentication method with the minimum permissions required. For the initial checkout, read-only access is sufficient. Do not create a broad write-enabled deploy key merely to run tests.

### High priority — run the isolated validator test

Once repository access is available, verify the exact checkout commit, review the working tree, and confirm available memory and disk headroom. Then build the validator image and run both reference missions in disposable containers with no network, read-only mounts and a non-root user.

### Medium priority — confirm CI through GitHub

Check the workflow run using an authenticated GitHub session and record the actual run status and associated commit.

### Medium priority — keep the report and test evidence together

Record the exact commit tested, build output, exit codes, test count and any failures. Keep public documentation free of secrets, host identifiers, public IP addresses and sensitive production details.

### Low priority — consider production resource guardrails separately

Review whether explicit CPU and memory limits are appropriate for the Quantivis deployment during a planned maintenance window. Do not change production resource settings as part of this validation session.

## 11. Overall outcome

**VPS discovery: completed.** The reported host and Quantivis health checks were satisfactory at the time of inspection.

**BaitQuest validator verification: incomplete.** Checkout authentication blocked the build, reference mission validation and local automated tests.

**Production safety: no unexpected changes reported.** No Quantivis restarts or rebuilds were observed.

This report documents the observed evidence and limitations as of 2026-10-28. It does not certify the BaitQuest validator as tested or production-ready.
