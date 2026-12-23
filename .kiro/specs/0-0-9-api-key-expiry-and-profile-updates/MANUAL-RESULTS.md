# Manual test results

| Time (UTC) | Step | Result | Detail |
|---|---|---|---|
| 2026-12-23T19:45:10Z | 00 both test users are CONFIRMED | FAIL | Cognito UserStatus of user A and user B |
| 2026-12-23T19:45:10Z | 00 user A has one key item | FAIL | no single KEY# item for user A |
| 2026-12-23T19:47:19Z | 00 both test users are CONFIRMED | FAIL | Cognito UserStatus of user A and user B |
| 2026-12-23T19:47:20Z | 00 user A has one key item | FAIL | no single KEY# item for user A |
| 2026-12-23T19:59:11Z | 00 both test users are CONFIRMED | PASS | Cognito UserStatus of user A and user B |
| 2026-12-23T19:59:12Z | 00 user A has one key item | PASS | found by email-index |
| 2026-12-23T19:59:45Z | 00 both test users are CONFIRMED | PASS | Cognito UserStatus of user A and user B |
| 2026-12-23T19:59:46Z | 00 user A has one key item | PASS | found by email-index |
| 2026-12-23T20:00:22Z | M1 keyed tools/list returns 200 | FAIL | wanted 200, got 307 |
| 2026-12-23T20:00:22Z | M1 no degraded auth status | PASS | X-MCP-Auth-Status is 'absent' |
| 2026-12-23T20:00:22Z | M1 tier limit seen | NOTE | X-RateLimit-Limit ; compare with the registered limit of the stage |
| 2026-12-23T20:04:18Z | M1 keyed tools/list returns 200 | FAIL | wanted 200, got 307 |
| 2026-12-23T20:04:18Z | M1 no degraded auth status | PASS | X-MCP-Auth-Status is 'absent' |
| 2026-12-23T20:04:18Z | M1 tier limit seen | NOTE | X-RateLimit-Limit ; compare with the registered limit of the stage |
| 2026-12-23T20:05:20Z | M1 keyed tools/list returns 200 | FAIL | wanted 200, got 307 |
| 2026-12-23T20:05:20Z | M1 no degraded auth status | PASS | X-MCP-Auth-Status is 'absent' |
| 2026-12-23T20:05:20Z | M1 tier limit seen | NOTE | X-RateLimit-Limit ; compare with the registered limit of the stage |
| 2026-12-23T20:17:38Z | 00 both test users are CONFIRMED | PASS | Cognito UserStatus of user A and user B |
| 2026-12-23T20:17:39Z | 00 user A has one key item | PASS | found by email-index |
| 2026-12-23T20:17:56Z | M1 keyed tools/list returns 200 | PASS | got 200 |
| 2026-12-23T20:17:56Z | M1 no degraded auth status | PASS | X-MCP-Auth-Status is 'absent' |
| 2026-12-23T20:17:56Z | M1 tier limit seen | NOTE | X-RateLimit-Limit 100; compare with the registered limit of the stage |
| 2026-12-23T20:48:42Z | M2 200 response | PASS | got 200 |
| 2026-12-23T20:48:43Z | M2 200 carries X-MCP-Key-Expires equal to keyExpiresAt | PASS | header matches the stored value |
| 2026-12-23T20:49:05Z | M2 429 after the limit | PASS | got 429 |
| 2026-12-23T20:49:05Z | M2 429 carries the same X-MCP-Key-Expires | PASS | header on the 429 equals the header on the 200 |
| 2026-12-23T20:49:32Z | M3 expired key gets 401 | PASS | got 401 |
| 2026-12-23T20:49:32Z | M3 body says API key expired | PASS | code -32001 |
| 2026-12-23T20:49:32Z | M3 no X-MCP-Key-Expires on the refusal | PASS | header absent |
| 2026-12-23T20:49:33Z | M3 ttl unchanged by the refused request | PASS | ttl before equals ttl after |
| 2026-12-23T20:49:53Z | M4 legacy key is accepted | PASS | HTTP 429 (429 is the rate limit from M2, after the key was accepted) |
| 2026-12-23T20:49:53Z | M4 X-MCP-Key-Expires is the Grace date | PASS | header equals the Grace date in the code |
| 2026-12-23T20:52:25Z | M5a legacy key | FAIL | tester answered no |
| 2026-12-23T20:54:16Z | M5a legacy key | PASS | confirmed by tester |
| 2026-12-23T20:54:45Z | M5b active key | PASS | confirmed by tester |
| 2026-12-23T20:55:10Z | M5c soon notice | PASS | confirmed by tester |
| 2026-12-23T20:55:32Z | M5d expired notice | PASS | confirmed by tester |
| 2026-12-23T20:56:28Z | M5e registered tier | PASS | confirmed by tester |
| 2026-12-23T20:57:26Z | M5f paid tier | PASS | confirmed by tester |
| 2026-12-23T20:57:46Z | M6 key is expired before regeneration | PASS | got 401 |
| 2026-12-23T20:58:25Z | M6 new key item found | PASS | pk changed after regeneration |
| 2026-12-23T20:58:26Z | M6 new key works | PASS | got 200 |
| 2026-12-23T20:58:27Z | M6 new expiry is about 120 days ahead | PASS | X-MCP-Key-Expires between 119 and 121 days from now |
| 2026-12-23T20:58:27Z | M6 old key no longer works | PASS | got 401 |
| 2026-12-23T20:58:27Z | M6 item has the new keyExpiresAt and keeps accountCreatedAt | PASS | stored keyExpiresAt equals the header; accountCreatedAt present |
| 2026-12-23T20:58:41Z | M6 page shows the new dates | PASS | confirmed by tester |
| 2026-12-23T20:59:27Z | M7 keyExpiresAt unchanged by redemption | PASS | keyExpiresAt before equals after |
| 2026-12-23T20:59:27Z | M7 tier is private and paid is remembered | PASS | tier private, fallbackTier paid, tierExpiresAt set |
| 2026-12-23T21:00:17Z | M7 page redraws with the tier and the next tier | FAIL | tester answered no |
| 2026-12-23T21:12:32Z | M7 keyExpiresAt unchanged by redemption | PASS | keyExpiresAt before equals after |
| 2026-12-23T21:12:32Z | M7 tier is private and paid is remembered | PASS | tier private, fallbackTier paid, tierExpiresAt set |
| 2026-12-23T21:12:32Z | M7 remembered paid outlasts private | FAIL | fallbackExpiresAt is after tierExpiresAt, so paid is restorable |
| 2026-12-23T21:13:11Z | M7 page redraws with the tier and the next tier | PASS | confirmed by tester |
| 2026-12-23T21:14:53Z | M7 remembered paid outlasts private | PASS | fallbackExpiresAt is after tierExpiresAt, so paid is restorable |
| 2026-12-23T21:16:09Z | M8 user B must change the password | PASS | UserStatus is FORCE_CHANGE_PASSWORD |
| 2026-12-23T21:17:41Z | M8 user B is CONFIRMED after the change | PASS | UserStatus is CONFIRMED |
| 2026-12-23T21:18:00Z | M8 reached the profile | PASS | confirmed by tester |
| 2026-12-23T21:18:12Z | M9 user B is in RESET_REQUIRED | PASS | UserStatus is RESET_REQUIRED |
| 2026-12-23T21:20:57Z | M9 user B is CONFIRMED after the reset | PASS | UserStatus is CONFIRMED |
| 2026-12-23T21:21:09Z | M9 admin reset flow | PASS | confirmed by tester |
| 2026-12-23T21:24:09Z | M10 R2 custom:tier in the ID token | NOTE | yes |
| 2026-12-23T21:24:33Z | M11 R3 AuthSessionValidity | NOTE | 3 |
| 2026-12-23T21:25:52Z | M12 ttl renewed to about 120 days | PASS | ttl is at least 119 days ahead after the profile sign-in |
| 2026-12-23T21:26:18Z | M13 user A item is gone by key | PASS | get-item returns no Item |
| 2026-12-23T21:26:19Z | M13 test voucher 1 is gone | PASS | get-item returns no Item |
| 2026-12-23T21:26:20Z | M13 test voucher 2 is gone | PASS | get-item returns no Item |
| 2026-12-23T21:26:20Z | M13 userA Cognito user is gone | PASS | UserNotFoundException |
| 2026-12-23T21:26:21Z | M13 userA Users items are gone | PASS | email-index count 0 |
| 2026-12-23T21:26:22Z | M13 userB Cognito user is gone | PASS | UserNotFoundException |
| 2026-12-23T21:26:22Z | M13 userB Users items are gone | PASS | email-index count 0 |
