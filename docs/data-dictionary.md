# Data dictionary: `assets` table

One row per physical item. Primary key: `asset_id`. All values are static (no formulas),
typed, and `NULL`/empty means "unknown", never a guess.

| Column | Type | Comes from (source column) | Rule | Used by |
|---|---|---|---|---|
| `asset_id` | text | No. aset | must match `PREFIX-ABC-123`; blank and example rows are skipped | key, search, display |
| `source_group` | text | source tab name | one of 6 groups | home tiles, filters |
| `category` | text | Tipe mesin / Kategori | copied as written | search, dashboard |
| `type` | text | Sub-tipe / Jenis | copied as written | search, dashboard |
| `name` | text | Nama, merk, tipe | copied as written; brand lives here | search (high weight) |
| `year_made` | number | Tahun dan no. seri | 4-digit year before the `/` | stored |
| `serial_no` | text | Tahun dan no. seri | text after the `/`; `?` becomes empty | stored |
| `country` | text | Negara pembuat | text before any bracket; unclear text becomes empty | stored |
| `qty` | number | Jumlah dan satuan | leading integer; machines are always 1 | display |
| `unit` | text | Jumlah dan satuan | unit/pcs/set/... | display |
| `location_code` | text | Lokasi | regex to 5 fixed codes | filter, dashboard |
| `readiness` | text | Kondisi | Ready / Belum siap / Rusak / Belum dicek (broken is checked first) | filter, dashboard |
| `stage` | text | Kondisi | repair stage if not ready | display |
| `is_complete` | number | Kondisi | 1 if described as complete | stored |
| `owner_status` | text | Status kepemilikan | for-sale marker | stored |
| `steam_capacity_tph` | number | Spesifikasi utama | boilers only; "t/h" pattern | search, dashboard |
| `max_pressure_bar` | number | Spesifikasi utama | bar, or kg/cm2 x 0.98 | stored |
| `fuel` | text | Spesifikasi utama | one fuel, or `multi` if several | search, dashboard |
| `size_inch` | number | Ukuran dan spesifikasi | parts only; "inci/inch/in", ignores ranges and words like "cincin" | search filter |
| `power_kw` | number | Spesifikasi utama (motor part) | kW as written; HP converted only if no kW is given | search filter |
| `pump_inlet_in` | number | spec text | number after "inlet", inches | search filter |
| `pump_outlet_in` | number | spec text | number after "outlet", inches | search filter |
| `flow_m3h` | number | spec text | m3/jam or m3/h | search filter |
| `head_m` | number | spec text | head in metres (feet converted only if stated) | search filter |
| `part_number` | text | Nama (part number) | text after "part number" | search |
| `compatible_with` | text | Cocok untuk mesin | copied | search |
| `documents` | text | Dokumen | copied | stored |
| `photo_url` | text | Link foto | only Drive links are shown | display |
| `old_id` | text | Catatan | text after "Nomor lama:" | search |
| `notes` | text | Catatan | copied | stored |
| `spec_text` | text | Spesifikasi | original text, kept for audit and fallback search | search (low weight) |
| `review_flags` | text | computed | names of fields that could not be parsed | admin |
| `is_active` | number | computed | 1 present in source, 0 removed (soft delete) | filter |
| `last_seen` | text | computed | date of the last run that saw the row | audit |

Deliberately **not** in this table: any price or valuation column.
