# Data quality: rules, gates and monitoring

## Checks that stop the run (nothing is written)
| Check | Why |
|---|---|
| duplicate `asset_id` | keys must be unique |
| a source tab or required column is missing | the source layout changed |
| active rows drop by more than 5% | likely a broken source, not real removals |
| another run holds the lock | no overlapping writes |

## Rules applied to every row
- Columns are read **by header name**, so reordering source columns is safe.
- Unparseable values stay empty and are listed in `review_flags`.
- Parsers are conservative: ranges, unclear plates and "kira-kira" values are not forced into numbers.
- Manual corrections live in an `overrides` tab (`asset_id`, `field`, `value`) and are re-applied on every rebuild, so fixes are not lost. Stale or invalid override rows are reported in the log.
- Rows removed from the source are kept with `is_active = 0`.

## Monitoring
- Every run appends to the `log` tab: status (`OK`, `DRY RUN OK`, `ABORTED`, `ERROR`), counts of added, changed and removed rows, and the active row count.
- A **dry run** shows the same counts without writing.
- Optional email on abort or error.
- Version history of the clean workbook acts as the backup.

## Testing
`node tests/search.test.js` runs the search and statistics logic on fictional sample data.
Parsers were also checked against real nameplate text before the repo was anonymised.
