#!/usr/bin/env bash
# Runs release.sh with stand-ins for every tool. Shows the order, and that a failure stops it.
set -euo pipefail
cd "$(dirname "$0")"
folder=$(mktemp -d)
trap 'rm -rf "$folder"' EXIT
export LOG=$folder/log

# Each stand-in writes down its call, and fails when the call contains $FAIL_AT.
for tool in node pnpm curl; do
  cat > "$folder/$tool" <<'STANDIN'
#!/usr/bin/env bash
call="$(basename "$0") $*"
echo "$call" >> "$LOG"
[[ -n ${FAIL_AT:-} && $call == *"$FAIL_AT"* ]] && exit 1
[[ $call == *"vercel@"*" deploy "*"apps/api"* ]] && echo "https://api.example.invalid"
[[ $call == *"vercel@"*" deploy "* && $call != *"apps/api"* ]] && echo "https://web.example.invalid"
exit 0
STANDIN
  chmod +x "$folder/$tool"
done

release() {
  : > "$LOG"
  env PATH="$folder:$PATH" PLIMSOLL_OWNER_URL=owner PLIMSOLL_APP_URL=app VERCEL_ORG_ID=o \
    VERCEL_TOKEN=t VERCEL_API_PROJECT_ID=a VERCEL_WEB_PROJECT_ID=w ./release.sh "$@" 2>/dev/null
}
fail() { echo "FAILED: $1" >&2 && cat "$LOG" >&2 && exit 1; }
# The calls without their arguments, as one line.
steps() { sed -E 's/.*(migrate|build|deploy|pull|v1\/health).*/\1/' "$LOG" | paste -sd' ' -; }

[[ $(release preview) == https://web.example.invalid ]] || fail "the address is the last line"
[[ $(steps) == "migrate build deploy v1/health pull build deploy" ]] || fail "the order: $(steps)"
grep -q 'DATABASE_URL=app' "$LOG" || fail "a preview uses its own database"
grep -q 'PLIMSOLL_API_URL=https://api.example.invalid' "$LOG" || fail "a preview uses its own API"

release production >/dev/null
grep -q -- '--env ' "$LOG" && fail "production has its variables from Terraform"
[[ $(grep -c -- 'deploy.*--prod' "$LOG") == 2 ]] || fail "both parts go to production"

for step in migrate "api build" "deploy --cwd" v1/health "vercel@69.10.0 build"; do
  if FAIL_AT=$step release production >/dev/null; then fail "went on after: $step"; fi
  [[ $(tail -n 1 "$LOG") == *"$step"* ]] || fail "something ran after: $step"
done
if release elsewhere >/dev/null; then fail "accepted an unknown target"; fi
echo "release.sh: order, addresses and 5 failures as expected"
