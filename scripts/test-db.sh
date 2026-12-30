#!/usr/bin/env sh
# Runs the pgTAP policy tests against the linked Supabase project without Docker (IMPLEMENTATION.md §8.2).
# Each test file runs in one transaction that ends in a deliberate error carrying the TAP summary and the names of
# any failed checks, so nothing is ever committed.
# Usage: sh scripts/test-db.sh [test files]   (needs `supabase link`; set SUPABASE_YES=1 to skip the hosted prompt)
set -eu
cd "$(dirname "$0")/.."
status=0
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
[ "$#" -gt 0 ] || set -- supabase/tests/database/*.test.sql
for file in "$@"; do
  # Record every assertion's TAP line, then replace the closing finish()/rollback with a summary that aborts.
  sed -E \
    -e 's/^select no_plan\(\);$/select no_plan(); create temp table tap (line text); grant all on tap to authenticated, anon;/' \
    -e 's/^select (is|isnt|ok|cmp_ok|throws_ok|lives_ok|is_empty|isnt_empty|results_eq)\(/insert into tap select \1(/' \
    -e '/^select \* from finish\(\);$/,$d' "$file" > "$tmp"
  printf '%s\n' "do \$\$ declare v_failed text; begin
  select string_agg(split_part(line, E'\\n', 1), ' | ') into v_failed from tap where line like 'not ok%';
  raise exception 'TAP_SUMMARY total=% failed=% [%]', _get('curr_test'), num_failed(), coalesce(v_failed, ''); end \$\$;" >> "$tmp"
  summary=$(supabase db query --remote ${SUPABASE_YES:+--yes} -f "$tmp" 2>&1 | grep -o 'TAP_SUMMARY total=[0-9]* failed=[0-9]* \[[^]]*\]' || true)
  if [ -z "$summary" ]; then
    echo "✗ $file: did not finish (rerun: supabase db query --remote -f <file> for the error)"; status=1
  elif echo "$summary" | grep -q 'failed=0 '; then
    echo "✓ $file: $(echo "$summary" | sed -E 's/^TAP_SUMMARY (total=[0-9]+ failed=[0-9]+).*/\1/')"
  else
    echo "✗ $file: ${summary#TAP_SUMMARY }"; status=1
  fi
done
exit $status
