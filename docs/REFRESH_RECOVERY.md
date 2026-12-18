# Durable mobile refresh recovery

## Current behavior

The backend stores refresh-token hashes. Once a rotation commits, the original response cannot be retrieved from the hash, and a retry can arrive after the existing grace window. A device fingerprint is client-reported, and an operation identifier is a correlation value. Neither authenticates recovery of a committed rotation. The mobile client can preserve a successor received before a storage failure while the process stays alive. Losing every response or terminating before the successor is saved needs server support.

## Protocol in the recovery candidate

- The native app generates an Ed25519 seed and stores it in the device-only SecureStore record. It enrolls the public key at password sign-in only for an approved device. Existing bearer sessions keep their current behavior. Possession of a legacy refresh token alone cannot enroll or replace a key. The seed protects against theft of a refresh token alone. This implementation does not provide a non-exportable hardware signing key.
- Persist one pending operation alongside the current credential pair before sending a refresh. Retry that operation after a lost reply or a restart. Clear the pending operation and install the successor together in one secure-storage write. A client that cannot save the pending operation waits for storage without sending a rotation request.
- Each request signs the predecessor hash, operation, fresh random nonce, and timestamp. The server accepts a 30-second clock skew and records each accepted nonce transactionally. A proof signed by the enrolled key outside that window, or an exact copy of one already used, is refused with `409 REFRESH_PROOF_RETRY`: no credentials, nothing spent, session untouched. The client corrects its clock from that response's `timestamp` (the envelope field; `details` is withheld in production) and signs the same operation once more. The window itself is unchanged. The device, session, user and token family must still be authorized before credentials are returned.
- Rotation records the operation with the successor in one database transaction. The server reconstructs the same refresh JWT from the recorded issuance and successor timestamps, checks its hash, and issues a fresh access JWT. The database never stores the raw credentials. Up to 31 subsequent attempts can recover a current successor within five minutes. An expired operation requires normal sign-in.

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

The candidate uses runtime `1.0.0-play-auth-v2` on Android and `1.0.0-auth-v2` on iOS. A rollback bundle within either runtime must retain the v2 reader and signing capability. A store rollback must use a higher build number and retain that functionality. Builds 12 and 13 cannot serve as rollback artifacts after a successful migration.

Android builds SecureStore from source with a patch applied by `npm postinstall`. The patch reports a failed disk commit before authentication advances its credential state. Recheck it when upgrading `expo-secure-store`.

`REFRESH_RECOVERY_ENROLLMENT_ENABLED` on the backend is the only switch. Keep it off until release validation passes. The production profile sets `EXPO_PUBLIC_REFRESH_RECOVERY`, so a store build offers a key at sign-in and the backend ignores it while the switch is off. Students who are already signed in stay signed in and keep the bearer protocol; they enroll at their next password sign-in, on the device row they already have. Turning off backend enrollment preserves existing enrolled families. Preserve the migration and keep a proof-capable backend revision available for rollback. Older servers reject proof-bound refresh JWTs because their audience differs, so a pre-recovery server cannot be a transparent rollback after enrollment begins.
