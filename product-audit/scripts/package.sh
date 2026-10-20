#!/bin/sh
# Build the downloadable audit package: the readable HTML report plus every deliverable, replay and raw result.
#   sh product-audit/scripts/package.sh            (from the repository root)
set -eu
cd "$(dirname "$0")/../.."
P=product-audit
OUT=engine-audit-2026-10-07
python3 $P/scripts/md2html.py --title "Engine audit – 52 Card Bust / 52 Card Undo (2026-10-07)" --out $P/BENCHMARK_REPORT.html \
  $P/BENCHMARK_REPORT.md $P/report/01-bust-results.md $P/report/02-undo-results.md $P/report/03-validation-hidden-info.md \
  $P/report/04-regressions-stress.md $P/report/05-server-concurrency.md $P/report/06-privacy-access.md $P/HOSTING_ESTIMATE.md \
  $P/PRIVACY_AND_API.md $P/FIXES.md $P/BENCHMARK_METHOD.md $P/COMMANDS.md
cp package-lock.json $P/package-lock.json.copy
rm -f $OUT.zip
# everything under product-audit (all logs included) except the superseded drafts and the fresh browser build
# (the build is the app itself and is reproducible with COMMANDS.md §13)
zip -r -q -9 $OUT.zip $P -x "$P/drafts/*" "$P/build-check/*" "*.DS_Store"
ls -la $OUT.zip
unzip -l $OUT.zip | tail -1
