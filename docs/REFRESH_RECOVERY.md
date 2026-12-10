# Durable mobile refresh recovery

## Current behavior

The backend stores refresh-token hashes. Once a rotation commits, the original response cannot be retrieved from the hash, and a retry can arrive after the existing grace window. A device fingerprint is client-reported, and an operation identifier is a correlation value. Neither authenticates recovery of a committed rotation. The mobile client can preserve a successor received before a storage failure while the process stays alive. Losing every response or terminating before the successor is saved needs server support.

## Recommended protocol

- Register a device-held signing key during an authenticated sign-in that satisfies the current device enrollment rules. Scope that key to the authenticated device and credential family. Existing bearer sessions keep their current behavior until an approved enrollment step establishes the key. Possession of a legacy refresh token alone cannot enroll or replace a key.
- Persist one pending operation alongside the current credential pair before sending a refresh. Retry that operation after a lost reply or a restart. Clear the pending operation and install the successor together in one secure-storage write. A client that cannot save the pending operation waits for storage without sending a rotation request.
- Require proof of the enrolled key on both the initial refresh and recovery. Use a reviewed proof-of-possession implementation with a fresh server challenge and binding to the operation and target session. The server must check proof, device authorization, current session state, and family state before returning credentials. [IETF RFC 9449](https://www.rfc-editor.org/rfc/rfc9449.html) describes sender-constrained tokens and server nonces. It does not define this application's operation recovery.
- Commit the operation outcome in the same database transaction as rotation. A second request for an authenticated operation returns that outcome while the successor is current and never rotates the family again. Returning an identical refresh token requires a short-lived, encrypted server-side result because the normal token table stores only hashes. Expire and purge recovery results, and deny recovery as soon as the family, session, or device loses authorization. Beyond the recovery lifetime, use ordinary reauthentication and preserve existing device enrollment.

## Security checks

| Scenario | Required outcome |
| --- | --- |
| A stolen token, including a token obtained with its operation identifier | A caller without the enrolled private key cannot recover credentials or change the enrolled key. |
| Concurrent requests or repeated use of a proof | A proof is usable once. Concurrent authenticated attempts for one operation create a single successor. |
| Request comes from another device | Recovery requires the key previously enrolled for that family. A matching device header grants no authorization. |
| An administrator revokes a session or device, or a family is marked compromised | Every recovery attempt is denied after revocation. Stored recovery results cannot restore a revoked session. |
| New protocol is unavailable or a legacy client submits a spent token | Preserve the existing legacy authorization and reuse behavior. A proof-enabled session cannot downgrade after an ambiguous result. |

## Release and rollback

Android builds 12 and 13 read `auth.accessToken` and `auth.refreshToken` separately. The new client reads either that pair or the existing unversioned `auth.tokenPair`, and writes a version-1 record to `auth.tokenPair` in one operation. It removes legacy keys only after the write and resumes cleanup on the next startup if cleanup was interrupted. An unreadable, corrupt, or unsupported canonical value never authorizes falling back to the legacy keys.

The candidate uses runtime `1.0.0-play-auth-v1` on Android and `1.0.0-auth-v1` on iOS. An OTA targeting either candidate runtime cannot reach a binary that only has the legacy reader. A rollback within the candidate runtime must retain a v1 reader, including in the embedded bundle. A store rollback must ship a forward-versioned binary that retains the reader. Builds 12 and 13 cannot serve as rollback artifacts after a successful migration. Verify both install-over-upgrade and an actual rollback build before promotion.

Keep new recovery disabled until real isolated backend and device tests cover disconnects after commit, two lost replies, process termination before persistence, storage access failures, concurrent requests, revocation, playback, and version rollback. Validate Android through Play Internal Testing and validate iOS natively before each platform rollout. The protocol above is a design. The current pull request has no server-side proof, enrollment, or recovery change.
