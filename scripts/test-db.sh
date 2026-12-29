#!/usr/bin/env sh
# Runs the pgTAP policy tests against the linked Supabase project without Docker (IMPLEMENTATION.md §8.2).
# Each test file runs in one transaction that ends in a deliberate error carrying the TAP summary, so nothing is
# ever committed. Usage: sh scripts/test-db.sh   (needs `supabase link` done, and asks to confirm the hosted run)
set -eu
cd "$(dirname "$0")/.."
status=0
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
for file in supabase/tests/database/*.test.sql; do
  # Replace the closing finish()/rollback with a summary that aborts the transaction.
  sed '/^select \* from finish();$/,$d' "$file" > "$tmp"
  printf '%s\n' "do \$\$ begin raise exception 'TAP_SUMMARY total=% failed=%', _get('curr_test'), num_failed(); end \$\$;" >> "$tmp"
  summary=$(supabase db query --remote ${SUPABASE_YES:+--yes} -f "$tmp" 2>&1 | grep -o 'TAP_SUMMARY total=[0-9]* failed=[0-9]*' || true)
  if [ -z "$summary" ]; then
    echo "✗ $file: did not finish (rerun: supabase db query --remote -f <file> for the error)"; status=1
  elif echo "$summary" | grep -q 'failed=0$'; then
    echo "✓ $file: ${summary#TAP_SUMMARY }"
  else
    echo "✗ $file: ${summary#TAP_SUMMARY }"; status=1
  fi
done
exit $status
