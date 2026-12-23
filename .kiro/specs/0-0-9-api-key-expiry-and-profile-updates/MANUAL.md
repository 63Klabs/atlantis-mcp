# Manual tests: API key expiry and profile updates

Spec: [requirements.md](requirements.md) (Requirement 19), [design.md](design.md) (Testing Strategy, checks M1 to M13). These steps need the deployed `test` stage, a browser, and real Cognito users, so the automated suite does not cover them.

Run them yourself after the pipeline has deployed `dev` to `test`. Implementing agents do not run them (Requirement 19.4).

## Prerequisites

- `bash` 4 or later, `curl` 7.x, `jq`, AWS CLI v2, and GNU `date` (`date -u -d '10 days'` is used; on macOS install `coreutils` and put `gdate` first as `date`)
- A browser with developer tools
- An AWS CLI profile for the `test` account that can read and write the stage's Users table (`GetItem`, `Query`, `PutItem`, `UpdateItem`, `DeleteItem`, and the `email-index`) and run `cognito-idp` `AdminGetUser`, `AdminSetUserPassword`, `AdminResetUserPassword`, `AdminDeleteUser`, `ListUserPoolClients`, and `DescribeUserPoolClient`
- Two test users you registered and confirmed on the stage's `/register/` page, with email addresses you own (user A for the key checks, user B for the password checks)
- `.env.sh` created from `env.sh.example` (below)
- The `dev` commit deployed to `test`. **Run M1 right after the deploy finishes** (it checks the IAM ordering)

How to run this file:

- Paste **one fenced block at a time**. A block that asks a question (`read`) ends with that question, so the rest of the block is not swallowed by the prompt.
- Run every block in the same terminal. In a new terminal, run Setup and Step 0 again.
- Steps are labeled `read-only` or `changes data`. Every step that changes data names what it changes. Step M13 removes everything the run created.
- Run only against `test`. The Setup block stops for any other stage.

## Variables you set

Copy the template, fill it in, and keep it out of git:

```bash
cp env.sh.example .env.sh
```

| Variable | Required | Where to find it |
|----------|----------|------------------|
| `STAGE` | Yes | Must be `test` |
| `AWS_PROFILE_NAME` | Yes | `aws configure list-profiles` |
| `USERS_TABLE` | Yes | `aws dynamodb list-tables --profile "$AWS_PROFILE_NAME" --query "TableNames[?ends_with(@, '-Users')]" --output text` |
| `USER_POOL_ID` | Yes | `aws cognito-idp list-user-pools --max-results 60 --profile "$AWS_PROFILE_NAME" --query 'UserPools[].[Id,Name]' --output text` |
| `API_BASE` | Yes | The stage's site origin: `https://` plus the domain that serves `/login/` and `/profile/` (the CloudFront distribution or the stage's custom domain). It must start with `https://` and have no trailing slash. Without a scheme, curl uses `http://` and CloudFront answers a POST with `307`. Do not use the `execute-api` endpoint: the browser steps need the site |
| `TEST_USER_EMAIL` | Yes | User A. An address you own |
| `TEST_USER_B_EMAIL` | Yes | User B. An address you own that can receive the reset code email |

Passwords and API keys are never stored in `.env.sh`. The steps ask for them with `read -rs`.

## Variables the steps create

| Variable | Created by | Used by |
|----------|------------|---------|
| `GRACE_DATE` | Setup | M4 |
| `PK` | Step 0, M6 | M2 to M7, M12, M13 |
| `TEST_API_KEY` | Step 0, M6 (kept in the shell only, not in `.state.sh`) | M1 to M7 |
| `VOUCHER_CODE` | M7 | M7, M13 |
| `VOUCHER_CODES` | M7 (every code created, space-separated) | M13 |
| `CLIENT_ID` | M11 | M11 |

## Setup

Run once per terminal, from inside the repository. A new terminal runs it again. Variables created by earlier steps are restored from `.state.sh`.

```bash
REPO="$(git rev-parse --show-toplevel)"
SPEC_DIR="$REPO/.kiro/specs/0-0-9-api-key-expiry-and-profile-updates"
RESULTS_DIR="$SPEC_DIR/.manual-results"
STATE_FILE="$SPEC_DIR/.state.sh"
MANUAL_RESULTS="$SPEC_DIR/MANUAL-RESULTS.md"
umask 077
mkdir -p "$RESULTS_DIR"; touch "$STATE_FILE"
export AWS_PAGER=""

if [ ! -f "$SPEC_DIR/.env.sh" ]; then
  echo "Missing $SPEC_DIR/.env.sh. Copy env.sh.example to .env.sh and fill it in." >&2
  return 1 2>/dev/null
fi
set -a; . "$SPEC_DIR/.env.sh"; . "$STATE_FILE"; set +a

if [ ! -f "$MANUAL_RESULTS" ]; then
  printf '# Manual test results\n\n| Time (UTC) | Step | Result | Detail |\n|---|---|---|---|\n' > "$MANUAL_RESULTS"
fi

# require_vars NAME...  -> returns 1 and lists any variable that is empty or unset
require_vars() {
  local missing=() v
  for v in "$@"; do [ -n "${!v:-}" ] || missing+=("$v"); done
  if [ "${#missing[@]}" -gt 0 ]; then echo "Missing variables: ${missing[*]}" >&2; return 1; fi
}

# save_var NAME VALUE  -> exports NAME and persists it in .state.sh for later steps and new terminals
save_var() {
  export "$1=$2"
  { grep -v "^export $1=" "$STATE_FILE" || true; } > "$STATE_FILE.tmp"
  printf 'export %s=%q\n' "$1" "$2" >> "$STATE_FILE.tmp"
  mv "$STATE_FILE.tmp" "$STATE_FILE"
}

# record STEP RESULT DETAIL  -> prints "RESULT  STEP (DETAIL)" and appends one row to MANUAL-RESULTS.md
# (RESULT: PASS, FAIL, or NOTE). Every outcome goes through record, so every outcome is printed once.
# Never pass an email, key, token, password, or account ID as DETAIL.
record() {
  printf '%-5s %s%s\n' "$2" "$1" "${3:+ ($3)}"
  printf '| %s | %s | %s | %s |\n' "$(date -u +%FT%TZ)" "$1" "$2" "${3//|/\\|}" >> "$MANUAL_RESULTS"
}

# <json on stdin> | check STEP DESCRIPTION [jq filter, default .]  -> prints and records PASS or FAIL
check() {
  local body; body="$(cat)"
  # aws dynamodb get-item prints nothing when there is no Item; treat that as an empty object
  [ -n "$body" ] || body='{}'
  if printf '%s' "$body" | jq -e "${3:-.}" >/dev/null 2>&1; then
    record "$1" PASS "$2"
  else
    record "$1" FAIL "$2"; return 1
  fi
}

# expect STEP WANTED GOT  -> records PASS when the two strings are equal (used for HTTP status codes)
expect() {
  if [ "$2" = "$3" ]; then record "$1" PASS "got $3"
  else record "$1" FAIL "wanted $2, got $3"; return 1; fi
}

# confirm STEP QUESTION  -> asks the tester about something seen in the browser. Always the last line of a block
confirm() {
  local a; read -r -p "$2 [y/n] " a
  case "$a" in
    y|Y) record "$1" PASS "confirmed by tester" ;;
    *)   record "$1" FAIL "tester answered no"; return 1 ;;
  esac
}

# Time helpers (GNU date). iso_in '10 days' -> ISO 8601 UTC; epoch_in '30 days' -> epoch seconds
iso_in() { date -u -d "$1" +%Y-%m-%dT%H:%M:%SZ; }
epoch_in() { date -u -d "$1" +%s; }
# jq function: seconds since the epoch of an ISO 8601 UTC string, with or without milliseconds
JQ_SEC='def sec: sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601;'

# header_of FILE NAME  -> the last value of a response header (case-insensitive), empty when absent
header_of() { grep -i "^$2:" "$1" | tail -1 | sed 's/^[^:]*: *//' | tr -d '\r'; }

# mcp_call PREFIX [KEY]  -> POST tools/list with the test key (or KEY). Writes PREFIX.json and PREFIX.headers, prints the HTTP status.
# The key goes to curl on stdin, so it is not in the process list.
mcp_call() {
  printf 'header = "Authorization: Bearer %s"\n' "${2:-$TEST_API_KEY}" | curl -sS -K - \
    -o "$1.json" -D "$1.headers" -w '%{http_code}' -X POST "$API_BASE/mcp/v1" \
    -H 'Content-Type: application/json' -H 'MCP-Protocol-Version: 2026-07-28' \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
}

# lookup_pk EMAIL  -> prints the pk of the one KEY# item for the email (read-only), nothing otherwise
lookup_pk() {
  aws dynamodb query --profile "$AWS_PROFILE_NAME" --table-name "$USERS_TABLE" --index-name email-index \
    --key-condition-expression 'email = :e' \
    --expression-attribute-values "$(jq -nc --arg e "$1" '{":e":{"S":$e}}')" \
    --output json \
    | jq -r '[.Items[] | select(.pk.S | startswith("KEY#")) | .pk.S] | if length == 1 then .[0] else empty end'
}

# get_fields PK OUTFILE  -> consistent read of the date and tier fields only (no email, no Cognito sub) (read-only)
get_fields() {
  aws dynamodb get-item --profile "$AWS_PROFILE_NAME" --table-name "$USERS_TABLE" --consistent-read \
    --key "$(jq -nc --arg pk "$1" '{pk:{S:$pk}}')" \
    --projection-expression 'keyExpiresAt, createdAt, accountCreatedAt, #t, tierExpiresAt, fallbackTier, fallbackExpiresAt, #l' \
    --expression-attribute-names '{"#t":"tier","#l":"ttl"}' \
    --output json > "$2"
}

# set_key_expiry PK ISO  -> (changes data) sets keyExpiresAt on an existing item
set_key_expiry() {
  aws dynamodb update-item --profile "$AWS_PROFILE_NAME" --table-name "$USERS_TABLE" \
    --key "$(jq -nc --arg pk "$1" '{pk:{S:$pk}}')" \
    --update-expression 'SET keyExpiresAt = :k' \
    --condition-expression 'attribute_exists(pk)' \
    --expression-attribute-values "$(jq -nc --arg k "$2" '{":k":{"S":$k}}')"
}

# set_tier PK TIER ENDISO  -> (changes data) sets tier and tierExpiresAt (empty ENDISO = no end date) and removes the remembered tier
set_tier() {
  aws dynamodb update-item --profile "$AWS_PROFILE_NAME" --table-name "$USERS_TABLE" \
    --key "$(jq -nc --arg pk "$1" '{pk:{S:$pk}}')" \
    --update-expression 'SET tier = :t, tierExpiresAt = :e REMOVE fallbackTier, fallbackExpiresAt' \
    --condition-expression 'attribute_exists(pk)' \
    --expression-attribute-values "$(jq -nc --arg t "$2" --arg e "$3" '{":t":{"S":$t},":e":(if $e == "" then {"NULL":true} else {"S":$e} end)}')"
}

require_vars STAGE AWS_PROFILE_NAME USERS_TABLE USER_POOL_ID API_BASE TEST_USER_EMAIL TEST_USER_B_EMAIL || return 1 2>/dev/null
if [ "$STAGE" != "test" ]; then
  echo "STAGE is '$STAGE'. This procedure runs only against the test stage." >&2
  return 1 2>/dev/null
fi
# API_BASE must be the HTTPS site origin. Without a scheme curl sends http://, and CloudFront
# answers the POST with a 307 redirect, so no request reaches the API.
case "$API_BASE" in
  https://*/) echo "API_BASE ends with '/'. Remove the trailing slash in .env.sh." >&2; return 1 2>/dev/null ;;
  https://*execute-api*) echo "API_BASE is the execute-api endpoint. Use the site origin that serves /login/ (CloudFront or the custom domain)." >&2; return 1 2>/dev/null ;;
  https://?*) ;;
  *) echo "API_BASE must start with https://. Fix it in .env.sh." >&2; return 1 2>/dev/null ;;
esac

# The Grace date the deployed code uses, read from the same commit (Design 1.1)
save_var GRACE_DATE "$(sed -n "s/^const LEGACY_KEY_GRACE_DATE = '\(.*\)';$/\1/p" "$REPO/application-infrastructure/src/lambda/layers/tier-common/nodejs/key-expiry.js")"

echo "Target: stage=$STAGE profile=$AWS_PROFILE_NAME table=$USERS_TABLE pool=$USER_POOL_ID base=$API_BASE"
echo "Grace date in code: ${GRACE_DATE:-NOT FOUND}"
echo "Account: $(aws sts get-caller-identity --profile "$AWS_PROFILE_NAME" --query Account --output text)"
echo "Confirm this is the intended test account before continuing."
```

> **Warning**: `.state.sh` and `.manual-results/` can hold personal data and key hashes. Both are git-ignored. Do not paste their contents into tickets or chat. `MANUAL-RESULTS.md` holds PASS, FAIL, and NOTE lines only, with no email, key, token, or password.

## Step 0. Find the test users and enter user A's key (read-only)

Looks up user A's item by email with a `query` on `email-index` and saves its `pk` as `PK`. Confirms both users are `CONFIRMED` in Cognito. It ends by asking for user A's current API key.

```bash
require_vars USERS_TABLE USER_POOL_ID TEST_USER_EMAIL TEST_USER_B_EMAIL AWS_PROFILE_NAME || return 1 2>/dev/null

for U in "$TEST_USER_EMAIL" "$TEST_USER_B_EMAIL"; do
  aws cognito-idp admin-get-user --profile "$AWS_PROFILE_NAME" --user-pool-id "$USER_POOL_ID" \
    --username "$U" --query UserStatus --output text
done | tee "$RESULTS_DIR/00-user-status.txt" \
  | jq -R . | jq -s 'length == 2 and all(. == "CONFIRMED")' \
  | check "00 both test users are CONFIRMED" "Cognito UserStatus of user A and user B"

save_var PK "$(lookup_pk "$TEST_USER_EMAIL")"
[ -n "$PK" ] && record "00 user A has one key item" PASS "found by email-index" \
  || record "00 user A has one key item" FAIL "no single KEY# item for user A"

get_fields "$PK" "$RESULTS_DIR/00-item-start.json"
jq '.Item | {tier: .tier.S, hasKeyExpiresAt: (.keyExpiresAt != null), hasAccountCreatedAt: (.accountCreatedAt != null)}' "$RESULTS_DIR/00-item-start.json"
echo "User A should be registered, with keyExpiresAt and accountCreatedAt present. If not, register a new user A after the deploy."

read -rs -p "User A's current API key (atl_..., from registration or the profile page): " TEST_API_KEY; echo; export TEST_API_KEY
```

Creates `PK` and `TEST_API_KEY`. The key stays in this shell only.

## M1. A valid key keeps its tier right after the deploy (read-only)

Proves the new `GetItem` projection is allowed by the Read function's role: the request is not served as `public` with `X-MCP-Auth-Status: degraded` (Requirement 19.2, IAM ordering). Run it as soon as the deploy has finished.

```bash
require_vars PK API_BASE TEST_API_KEY || return 1 2>/dev/null

CODE="$(mcp_call "$RESULTS_DIR/01-tools-list")"
expect "M1 keyed tools/list returns 200" 200 "$CODE"

STATUS_HDR="$(header_of "$RESULTS_DIR/01-tools-list.headers" X-MCP-Auth-Status)"
# Only a 200 proves the request reached the Read function; a redirect or edge error has no auth header at all
if [ "$CODE" != "200" ]; then
  record "M1 no degraded auth status" FAIL "not checked: HTTP $CODE did not reach the Read function"
elif [ "$STATUS_HDR" = "degraded" ]; then
  record "M1 no degraded auth status" FAIL "X-MCP-Auth-Status is degraded"
else
  record "M1 no degraded auth status" PASS "X-MCP-Auth-Status is '${STATUS_HDR:-absent}'"
fi
record "M1 tier limit seen" NOTE "X-RateLimit-Limit $(header_of "$RESULTS_DIR/01-tools-list.headers" X-RateLimit-Limit); compare with the registered limit of the stage"
```

Expect two `PASS` lines and one `NOTE` line. A `degraded` header means the Read function's role did not yet allow the new attributes.

## M2. `X-MCP-Key-Expires` on a 200 and on a 429 (changes data: spends the key's request window)

Sends one request and compares the header with the stored `keyExpiresAt`. Then sends requests until the key's rate limit answers 429. This uses up user A's request window for the current tier. Later steps accept a 429 where only the key's validity matters, and M5 to M7 change the tier, which starts a fresh count.

```bash
require_vars PK API_BASE TEST_API_KEY || return 1 2>/dev/null

CODE="$(mcp_call "$RESULTS_DIR/02-ok")"
expect "M2 200 response" 200 "$CODE"
HDR_EXP="$(header_of "$RESULTS_DIR/02-ok.headers" X-MCP-Key-Expires)"
get_fields "$PK" "$RESULTS_DIR/02-item.json"
jq --arg h "$HDR_EXP" "$JQ_SEC"' ($h | length > 0) and (($h | sec) == (.Item.keyExpiresAt.S | sec))' "$RESULTS_DIR/02-item.json" \
  | check "M2 200 carries X-MCP-Key-Expires equal to keyExpiresAt" "header matches the stored value"

LIMIT="$(header_of "$RESULTS_DIR/02-ok.headers" X-RateLimit-Limit)"
case "$LIMIT" in
  ''|*[!0-9]*) record "M2 429 response" NOTE "no numeric X-RateLimit-Limit; not run" ;;
  *)
    if [ "$LIMIT" -gt 500 ]; then
      record "M2 429 response" NOTE "limit $LIMIT is above 500; not run"
    else
      CODE=200; N=0
      while [ "$N" -le "$LIMIT" ] && [ "$CODE" != "429" ]; do
        CODE="$(mcp_call "$RESULTS_DIR/02-burst")"; N=$((N + 1))
      done
      expect "M2 429 after the limit" 429 "$CODE"
      HDR_429="$(header_of "$RESULTS_DIR/02-burst.headers" X-MCP-Key-Expires)"
      jq -n --arg a "$HDR_EXP" --arg b "$HDR_429" '$b != "" and $a == $b' \
        | check "M2 429 carries the same X-MCP-Key-Expires" "header on the 429 equals the header on the 200"
    fi
    ;;
esac
```

Expect `PASS` for the 200, the header match, the 429, and the header on the 429. If the window rolled over during the burst, the 429 check fails: wait for the next window and run the block again.

## M3. An expired key is refused and `ttl` is unchanged (changes data)

Changes: sets `keyExpiresAt` on user A's item to yesterday. Undone by: M4 (sets the legacy form), M6 (regeneration), and M13 (delete).

```bash
require_vars PK API_BASE TEST_API_KEY || return 1 2>/dev/null

get_fields "$PK" "$RESULTS_DIR/03-before.json"
set_key_expiry "$PK" "$(iso_in '-1 day')"

CODE="$(mcp_call "$RESULTS_DIR/03-expired")"
expect "M3 expired key gets 401" 401 "$CODE"
jq -e '.error.code == -32001 and .error.message == "API key expired"' "$RESULTS_DIR/03-expired.json" >/dev/null \
  && record "M3 body says API key expired" PASS "code -32001" || record "M3 body says API key expired" FAIL "unexpected body"
[ -z "$(header_of "$RESULTS_DIR/03-expired.headers" X-MCP-Key-Expires)" ] \
  && record "M3 no X-MCP-Key-Expires on the refusal" PASS "header absent" \
  || record "M3 no X-MCP-Key-Expires on the refusal" FAIL "header present"

get_fields "$PK" "$RESULTS_DIR/03-after.json"
jq -s '.[0].Item.ttl.N == .[1].Item.ttl.N' "$RESULTS_DIR/03-before.json" "$RESULTS_DIR/03-after.json" \
  | check "M3 ttl unchanged by the refused request" "ttl before equals ttl after"
```

Expect four `PASS` lines.

## M4. A legacy item works until the Grace date (changes data)

Changes: removes `keyExpiresAt` from user A's item and sets `createdAt` to 2020-01-01. By the Legacy rule the key then expires on the Grace date. Undone by: M6 (regeneration) and M13 (delete). This check needs today's date to be before the Grace date.

```bash
require_vars PK API_BASE TEST_API_KEY GRACE_DATE AWS_PROFILE_NAME USERS_TABLE || return 1 2>/dev/null

if [ "$(date -u +%s)" -ge "$(date -u -d "$GRACE_DATE" +%s)" ]; then
  record "M4 legacy item" NOTE "the Grace date has passed; not run"
else
  aws dynamodb update-item --profile "$AWS_PROFILE_NAME" --table-name "$USERS_TABLE" \
    --key "$(jq -nc --arg pk "$PK" '{pk:{S:$pk}}')" \
    --update-expression 'SET createdAt = :c REMOVE keyExpiresAt' \
    --condition-expression 'attribute_exists(pk)' \
    --expression-attribute-values '{":c":{"S":"2020-01-01T00:00:00Z"}}'

  CODE="$(mcp_call "$RESULTS_DIR/04-legacy")"
  case "$CODE" in
    200|429) record "M4 legacy key is accepted" PASS "HTTP $CODE (429 is the rate limit from M2, after the key was accepted)" ;;
    *)       record "M4 legacy key is accepted" FAIL "HTTP $CODE" ;;
  esac
  HDR_LEGACY="$(header_of "$RESULTS_DIR/04-legacy.headers" X-MCP-Key-Expires)"
  jq -n --arg h "$HDR_LEGACY" --arg g "$GRACE_DATE" "$JQ_SEC"' $h != "" and (($h | sec) == ($g | sec))' \
    | check "M4 X-MCP-Key-Expires is the Grace date" "header equals the Grace date in the code"
fi
```

Expect two `PASS` lines. The profile page shows the Grace date as the key's expiry in M5.

## M5. Profile page: key dates, notices, and the upgrade section (changes data)

Changes: user A's `keyExpiresAt` and `tier` (with `tierExpiresAt`). Undone by: M6 and M7 set them again, and M13 deletes the item. Sign in as user A at `"$API_BASE/login/"` in a browser. It opens `/profile/`. After each block, reload the profile page, then answer the question.

The "Then:" lines for a voucher over `paid` are checked in M7, which redeems the voucher.

**M5a. Legacy key shows the Grace date.** The item is still in the M4 form.

```bash
require_vars API_BASE GRACE_DATE || return 1 2>/dev/null
# The page shows dates in the browser's time zone. Both stored values are midnight UTC, so west of UTC
# they show as the day before. These are the dates to expect if this shell and the browser share a zone.
ISSUED_LOCAL="$(date -d 2020-01-01T00:00:00Z +%F)"; GRACE_LOCAL="$(date -d "$GRACE_DATE" +%F)"
echo "Reload $API_BASE/profile/ as user A."
confirm "M5a legacy key" "Does Issued show $ISSUED_LOCAL and Expires show $GRACE_LOCAL (the Grace date $GRACE_DATE in your time zone, in the page's date format), with no notice?"
```

**M5b. Active key with the expiry far away.**

```bash
require_vars PK API_BASE || return 1 2>/dev/null
set_key_expiry "$PK" "$(iso_in '100 days')"
echo "Reload $API_BASE/profile/ as user A."
confirm "M5b active key" "Does Expires show a date about 100 days ahead, with no expiry notice?"
```

**M5c. Key that expires soon.**

```bash
require_vars PK API_BASE || return 1 2>/dev/null
set_key_expiry "$PK" "$(iso_in '10 days')"
echo "Reload $API_BASE/profile/ as user A."
confirm "M5c soon notice" "Does a notice say the key expires on a date about 10 days ahead and tell you to regenerate?"
```

**M5d. Expired key.**

```bash
require_vars PK API_BASE || return 1 2>/dev/null
set_key_expiry "$PK" "$(iso_in '-1 day')"
echo "Reload $API_BASE/profile/ as user A."
confirm "M5d expired notice" "Does a notice say the key expired on yesterday's date and tell you to regenerate?"
```

**M5e. Upgrade section for `registered`.**

```bash
require_vars PK API_BASE || return 1 2>/dev/null
set_tier "$PK" registered ""
echo "Reload $API_BASE/profile/ as user A."
confirm "M5e registered tier" "Is the Upgrade section visible, and is the Tier ends row hidden?"
```

**M5f. Upgrade section hidden for `paid`.**

```bash
require_vars PK API_BASE || return 1 2>/dev/null
set_tier "$PK" paid "$(iso_in '20 days')"
echo "Reload $API_BASE/profile/ as user A."
confirm "M5f paid tier" "Is the Upgrade section hidden, and does Tier ends show a date about 20 days ahead?"
```

## M6. Regenerating after expiry (changes data)

Changes: user A's item. Regeneration deletes the old item and writes a new one under a new `pk`, so `PK` and `TEST_API_KEY` change. Undone by: M13 (delete).

First make the key expired again and confirm the Read function refuses it. The block ends with a prompt for the new key.

```bash
require_vars PK API_BASE TEST_API_KEY || return 1 2>/dev/null

set_key_expiry "$PK" "$(iso_in '-1 day')"
CODE="$(mcp_call "$RESULTS_DIR/06-expired")"
expect "M6 key is expired before regeneration" 401 "$CODE"

echo "In the browser, reload $API_BASE/profile/ as user A, choose Regenerate API Key, and copy the new key. It is shown once."
OLD_KEY="$TEST_API_KEY"; export OLD_KEY
read -rs -p "New API key (atl_...): " TEST_API_KEY; echo; export TEST_API_KEY
```

Then check the new key and the new item:

```bash
require_vars API_BASE TEST_API_KEY OLD_KEY USERS_TABLE TEST_USER_EMAIL PK || return 1 2>/dev/null

OLD_PK="$PK"; NEW_PK=""
for I in 1 2 3 4 5 6; do
  NEW_PK="$(lookup_pk "$TEST_USER_EMAIL")"
  [ -n "$NEW_PK" ] && [ "$NEW_PK" != "$OLD_PK" ] && break
  NEW_PK=""; sleep 5
done
if [ -n "$NEW_PK" ]; then save_var PK "$NEW_PK"; record "M6 new key item found" PASS "pk changed after regeneration"
else record "M6 new key item found" FAIL "no new item on email-index after 30 s"; fi

CODE="$(mcp_call "$RESULTS_DIR/06-new-key")"
expect "M6 new key works" 200 "$CODE"
HDR_NEW="$(header_of "$RESULTS_DIR/06-new-key.headers" X-MCP-Key-Expires)"
jq -n --arg h "$HDR_NEW" --argjson lo "$(epoch_in '119 days')" --argjson hi "$(epoch_in '121 days')" "$JQ_SEC"' ($h | sec) as $e | $e >= $lo and $e <= $hi' \
  | check "M6 new expiry is about 120 days ahead" "X-MCP-Key-Expires between 119 and 121 days from now"

CODE="$(mcp_call "$RESULTS_DIR/06-old-key" "$OLD_KEY")"
expect "M6 old key no longer works" 401 "$CODE"
unset OLD_KEY

get_fields "$PK" "$RESULTS_DIR/06-item.json"
jq --arg h "$HDR_NEW" "$JQ_SEC"' (.Item.keyExpiresAt.S | sec) == ($h | sec) and (.Item.accountCreatedAt.S != null)' "$RESULTS_DIR/06-item.json" \
  | check "M6 item has the new keyExpiresAt and keeps accountCreatedAt" "stored keyExpiresAt equals the header; accountCreatedAt present"

echo "Reload $API_BASE/profile/ as user A."
confirm "M6 page shows the new dates" "Do Issued and Expires show new dates (Expires about 120 days ahead) and is the expiry notice gone?"
```

## M7. Voucher redemption leaves the key expiry alone (changes data)

Changes: user A's tier (to `paid`, 60 days) and a new voucher item `VOUCHER#<code>` that grants `private` for 30 days, once. Undone by: M13 (deletes every voucher this run created, and user A).

`paid` must outlast the voucher. A remembered tier that ends at or before the new tier's end date cannot be restored (Design 1.2), so with a shorter `paid` the page correctly shows "Then: Registered". Here `paid` ends 30 days after `private`, so the page shows "Then: Paid until" that date.

The first block prepares the data and ends with instructions. Running it again creates a new voucher; M13 deletes all of them.

```bash
require_vars PK USERS_TABLE AWS_PROFILE_NAME API_BASE || return 1 2>/dev/null

set_tier "$PK" paid "$(iso_in '60 days')"
# Keep every voucher code this run creates, so M13 deletes them all (also a code from an earlier attempt)
add_voucher_code() { case " ${VOUCHER_CODES:-} " in *" $1 "*) ;; *) save_var VOUCHER_CODES "${VOUCHER_CODES:+$VOUCHER_CODES }$1" ;; esac; }
[ -n "${VOUCHER_CODE:-}" ] && add_voucher_code "$VOUCHER_CODE"
save_var VOUCHER_CODE "MANUALTEST$(date -u +%s)"
add_voucher_code "$VOUCHER_CODE"
aws dynamodb put-item --profile "$AWS_PROFILE_NAME" --table-name "$USERS_TABLE" \
  --condition-expression 'attribute_not_exists(pk)' \
  --item "$(jq -nc --arg c "$VOUCHER_CODE" --arg x "$(iso_in '7 days')" \
    '{pk:{S:("VOUCHER#" + $c)},targetTier:{S:"private"},durationDays:{N:"30"},maxUses:{N:"1"},currentUses:{N:"0"},expiresAt:{S:$x},createdBy:{S:"manual-test"}}')"

get_fields "$PK" "$RESULTS_DIR/07-before.json"
echo "In the browser, reload $API_BASE/profile/ as user A, enter this code under Promotion Code, and choose Redeem: $VOUCHER_CODE"
```

After you redeem it, run the second block:

```bash
require_vars PK || return 1 2>/dev/null

get_fields "$PK" "$RESULTS_DIR/07-after.json"
jq -s '.[0].Item.keyExpiresAt.S == .[1].Item.keyExpiresAt.S and (.[1].Item.keyExpiresAt.S != null)' "$RESULTS_DIR/07-before.json" "$RESULTS_DIR/07-after.json" \
  | check "M7 keyExpiresAt unchanged by redemption" "keyExpiresAt before equals after"
jq '.Item.tier.S == "private" and .Item.fallbackTier.S == "paid" and (.Item.tierExpiresAt.S != null)' "$RESULTS_DIR/07-after.json" \
  | check "M7 tier is private and paid is remembered" "tier private, fallbackTier paid, tierExpiresAt set"

jq '(.Item.fallbackExpiresAt.S != null) and ((.Item.fallbackExpiresAt.S | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601) > (.Item.tierExpiresAt.S | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601))' "$RESULTS_DIR/07-after.json" \
  | check "M7 remembered paid outlasts private" "fallbackExpiresAt is after tierExpiresAt, so paid is restorable"

confirm "M7 page redraws with the tier and the next tier" "Without a reload, does the page show Private with a Tier ends date about 30 days ahead ($(date -d '30 days' +%F)), a Then: line 'Paid until' a date about 60 days ahead ($(date -d '60 days' +%F)), and a hidden Upgrade section?"
```

## M8. Administrator-set temporary password (changes data)

Changes: user B's Cognito password. The user must choose a new password at the next sign-in. Undone by: M13 (delete). The first block asks for the temporary password and does nothing else.

```bash
read -rs -p "Temporary password for user B (8+ characters with upper-case, lower-case, number, and symbol): " TEMP_PW; echo
```

```bash
require_vars USER_POOL_ID TEST_USER_B_EMAIL TEMP_PW AWS_PROFILE_NAME API_BASE || return 1 2>/dev/null

# The password is part of the aws command line while it runs. Run this on a machine you control.
aws cognito-idp admin-set-user-password --profile "$AWS_PROFILE_NAME" --user-pool-id "$USER_POOL_ID" \
  --username "$TEST_USER_B_EMAIL" --password "$TEMP_PW" --no-permanent
unset TEMP_PW

aws cognito-idp admin-get-user --profile "$AWS_PROFILE_NAME" --user-pool-id "$USER_POOL_ID" \
  --username "$TEST_USER_B_EMAIL" --query UserStatus --output json \
  | check "M8 user B must change the password" "UserStatus is FORCE_CHANGE_PASSWORD" '. == "FORCE_CHANGE_PASSWORD"'

echo "In a private browser window, sign in at $API_BASE/login/ as user B with the temporary password."
echo "Expected: a notice that an administrator requires a new password, and a new-password step. Choose a new password."
```

After you have set the new password, run:

```bash
require_vars USER_POOL_ID TEST_USER_B_EMAIL AWS_PROFILE_NAME || return 1 2>/dev/null

aws cognito-idp admin-get-user --profile "$AWS_PROFILE_NAME" --user-pool-id "$USER_POOL_ID" \
  --username "$TEST_USER_B_EMAIL" --query UserStatus --output json \
  | check "M8 user B is CONFIRMED after the change" "UserStatus is CONFIRMED" '. == "CONFIRMED"'

confirm "M8 reached the profile" "Did the sign-in page show the administrator notice and the new-password step, and did the site then open the profile page?"
```

## M9. Administrator reset (changes data)

Changes: user B's Cognito password state. Cognito emails a verification code to user B. Undone by: M13 (delete).

```bash
require_vars USER_POOL_ID TEST_USER_B_EMAIL AWS_PROFILE_NAME API_BASE || return 1 2>/dev/null

aws cognito-idp admin-reset-user-password --profile "$AWS_PROFILE_NAME" --user-pool-id "$USER_POOL_ID" \
  --username "$TEST_USER_B_EMAIL"

aws cognito-idp admin-get-user --profile "$AWS_PROFILE_NAME" --user-pool-id "$USER_POOL_ID" \
  --username "$TEST_USER_B_EMAIL" --query UserStatus --output json \
  | check "M9 user B is in RESET_REQUIRED" "UserStatus is RESET_REQUIRED" '. == "RESET_REQUIRED"'

echo "In a private browser window, sign in at $API_BASE/login/ as user B with the password you set in M8."
echo "Expected: a notice, then the forgot-password page with the email filled in. Enter the emailed code and a new password."
```

After you have completed the reset, run:

```bash
require_vars USER_POOL_ID TEST_USER_B_EMAIL AWS_PROFILE_NAME || return 1 2>/dev/null

aws cognito-idp admin-get-user --profile "$AWS_PROFILE_NAME" --user-pool-id "$USER_POOL_ID" \
  --username "$TEST_USER_B_EMAIL" --query UserStatus --output json \
  | check "M9 user B is CONFIRMED after the reset" "UserStatus is CONFIRMED" '. == "CONFIRMED"'

confirm "M9 admin reset flow" "Did the sign-in page tell you an administrator reset the password and send you to the forgot-password page with your email filled in and a notice, and did the code and new password complete the reset?"
```

## M10. R2: is `custom:tier` in the ID token? (read-only)

Answers PLAN.md R2. Sign in as any test user, open `"$API_BASE/profile/"`, open the browser developer tools console, and paste the snippet. It prints only whether the claim is present, never the token.

```javascript
['localStorage', 'sessionStorage'].forEach(function (name) {
  var store = window[name];
  Object.keys(store).filter(function (k) { return k.endsWith('.idToken'); }).forEach(function (k) {
    var payload = JSON.parse(atob(store[k].split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    console.log(name + ': custom:tier present = ' + ('custom:tier' in payload));
  });
});
```
 
Then record the answer (`yes`, `no`, or `none` when the snippet printed nothing):

```bash
read -r -p "Was custom:tier present in the ID token? (yes/no/none) " ANSWER
case "$ANSWER" in yes|no|none) record "M10 R2 custom:tier in the ID token" NOTE "$ANSWER" ;; *) echo "Answer yes, no, or none." ;; esac
```

## M11. R3: `AuthSessionValidity` (read-only)

Answers PLAN.md R3. Looks up the pool's single app client and records only the `AuthSessionValidity` value (minutes; `null` means the Cognito default).

```bash
require_vars USER_POOL_ID AWS_PROFILE_NAME || return 1 2>/dev/null

save_var CLIENT_ID "$(aws cognito-idp list-user-pool-clients --profile "$AWS_PROFILE_NAME" --user-pool-id "$USER_POOL_ID" \
  --output json | jq -r 'if (.UserPoolClients | length) == 1 then .UserPoolClients[0].ClientId else empty end')"
require_vars CLIENT_ID || return 1 2>/dev/null

aws cognito-idp describe-user-pool-client --profile "$AWS_PROFILE_NAME" --user-pool-id "$USER_POOL_ID" \
  --client-id "$CLIENT_ID" --query 'UserPoolClient.{AuthSessionValidity: AuthSessionValidity}' --output json \
  | tee "$RESULTS_DIR/11-auth-session-validity.json" > /dev/null
record "M11 R3 AuthSessionValidity" NOTE "$(jq -r '.AuthSessionValidity // "null (default)"' "$RESULTS_DIR/11-auth-session-validity.json")"
```

Expect a `NOTE` line with the value.

## M12. Profile sign-in renews `ttl` (changes data)

Changes: sets user A's `ttl` to 30 days ahead; the profile sign-in sets it back to about 120 days ahead. Undone by: M13 (delete).

```bash
require_vars PK USERS_TABLE AWS_PROFILE_NAME API_BASE || return 1 2>/dev/null

aws dynamodb update-item --profile "$AWS_PROFILE_NAME" --table-name "$USERS_TABLE" \
  --key "$(jq -nc --arg pk "$PK" '{pk:{S:$pk}}')" \
  --update-expression 'SET #l = :t' \
  --condition-expression 'attribute_exists(pk)' \
  --expression-attribute-names '{"#l":"ttl"}' \
  --expression-attribute-values "$(jq -nc --arg t "$(epoch_in '30 days')" '{":t":{"N":$t}}')"

echo "In the browser, sign out, sign in as user A at $API_BASE/login/, and wait for the profile page to load. Then run the next block."
```

```bash
require_vars PK || return 1 2>/dev/null

sleep 3
get_fields "$PK" "$RESULTS_DIR/12-after.json"
jq --argjson lo "$(epoch_in '119 days')" '(.Item.ttl.N | tonumber) >= $lo' "$RESULTS_DIR/12-after.json" \
  | check "M12 ttl renewed to about 120 days" "ttl is at least 119 days ahead after the profile sign-in"
```

## M13. Cleanup: delete the test users and their records (changes data)

Deletes both test users from Cognito, every `KEY#` item stored under their emails in the Users table, and the test voucher. Then confirms each is gone. It does not remove the stage's rate-limit records, which expire on their own `ttl`. Run it even when an earlier step failed.

```bash
require_vars USER_POOL_ID USERS_TABLE TEST_USER_EMAIL TEST_USER_B_EMAIL AWS_PROFILE_NAME || return 1 2>/dev/null

# delete_test_user EMAIL TAG  -> deletes the Cognito user and every KEY# item for the email
delete_test_user() {
  local email="$1" tag="$2" pk
  aws cognito-idp admin-delete-user --profile "$AWS_PROFILE_NAME" --user-pool-id "$USER_POOL_ID" \
    --username "$email" 2> "$RESULTS_DIR/13-$tag-cognito-delete.err" \
    || record "M13 $tag Cognito delete" NOTE "admin-delete-user returned an error (user may already be gone)"
  while IFS= read -r pk; do
    aws dynamodb delete-item --profile "$AWS_PROFILE_NAME" --table-name "$USERS_TABLE" \
      --key "$(jq -nc --arg pk "$pk" '{pk:{S:$pk}}')"
  done < <(aws dynamodb query --profile "$AWS_PROFILE_NAME" --table-name "$USERS_TABLE" --index-name email-index \
      --key-condition-expression 'email = :e' \
      --expression-attribute-values "$(jq -nc --arg e "$email" '{":e":{"S":$e}}')" \
      --output json | jq -r '.Items[] | select(.pk.S | startswith("KEY#")) | .pk.S')
}

# gone_test_user EMAIL TAG  -> confirms the Cognito user and the Users items are gone (the index may lag, so retry)
gone_test_user() {
  local email="$1" tag="$2" n=""
  if aws cognito-idp admin-get-user --profile "$AWS_PROFILE_NAME" --user-pool-id "$USER_POOL_ID" \
       --username "$email" 2>&1 | grep -q UserNotFoundException; then
    record "M13 $tag Cognito user is gone" PASS "UserNotFoundException"
  else
    record "M13 $tag Cognito user is gone" FAIL "admin-get-user did not report UserNotFoundException"
  fi
  for I in 1 2 3 4 5 6; do
    n="$(aws dynamodb query --profile "$AWS_PROFILE_NAME" --table-name "$USERS_TABLE" --index-name email-index \
      --key-condition-expression 'email = :e' \
      --expression-attribute-values "$(jq -nc --arg e "$email" '{":e":{"S":$e}}')" \
      --select COUNT --query Count --output text)"
    [ "$n" = "0" ] && break
    sleep 5
  done
  [ "$n" = "0" ] && record "M13 $tag Users items are gone" PASS "email-index count 0" \
    || record "M13 $tag Users items are gone" FAIL "email-index count $n"
}

delete_test_user "$TEST_USER_EMAIL" userA
delete_test_user "$TEST_USER_B_EMAIL" userB

if [ -n "${PK:-}" ]; then
  aws dynamodb get-item --profile "$AWS_PROFILE_NAME" --table-name "$USERS_TABLE" --consistent-read \
    --key "$(jq -nc --arg pk "$PK" '{pk:{S:$pk}}')" --output json \
    | check "M13 user A item is gone by key" "get-item returns no Item" '.Item == null'
fi

# Every voucher this run created (M7 keeps them in VOUCHER_CODES), plus the current code
VN=0
for C in $(printf '%s\n' ${VOUCHER_CODES:-} ${VOUCHER_CODE:-} | sort -u); do
  VN=$((VN + 1))
  aws dynamodb delete-item --profile "$AWS_PROFILE_NAME" --table-name "$USERS_TABLE" \
    --key "$(jq -nc --arg c "$C" '{pk:{S:("VOUCHER#" + $c)}}')"
  aws dynamodb get-item --profile "$AWS_PROFILE_NAME" --table-name "$USERS_TABLE" --consistent-read \
    --key "$(jq -nc --arg c "$C" '{pk:{S:("VOUCHER#" + $c)}}')" --output json \
    | check "M13 test voucher $VN is gone" "get-item returns no Item" '.Item == null'
done

gone_test_user "$TEST_USER_EMAIL" userA
gone_test_user "$TEST_USER_B_EMAIL" userB
unset TEST_API_KEY OLD_KEY TEMP_PW
```

Expect `PASS` for both Cognito users, both Users checks, the item by key, and each voucher. A `NOTE` that `admin-delete-user` returned an error is normal when the stage's cleanup function already removed the user after the item was deleted.

## Results

Outcomes are in [MANUAL-RESULTS.md](MANUAL-RESULTS.md). Raw output per step is in `.manual-results/` (not committed). To start a clean run, delete `MANUAL-RESULTS.md` and `.manual-results/`.

After the run, tell the implementing agent it is done. It copies the PASS and FAIL outcome of M1 to M13 into `VERIFICATION.md` (task 12.1). Do not paste emails, keys, hashes, tokens, or passwords into that file.
