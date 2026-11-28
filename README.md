# Workshop Inventory Assistant

From a hand-edited spreadsheet to a clean, governed table and a phone-friendly dashboard,
built end to end on free Google tools (Sheets and Apps Script). All data in this repository is
**fictional sample data**.

**Try it:** open [`docs/demo.html`](docs/demo.html) in a browser (or enable GitHub Pages on the
`docs/` folder for a live link). Passcode: `demo`.

## The flow

```mermaid
flowchart LR
  subgraph S1[1. Acquire]
    A[Source sheet<br/>hand-edited, 6 tabs<br/>free text]
  end
  subgraph S2[2. Clean and govern]
    B[Nightly batch<br/>parse and validate]
    C[(assets table<br/>typed, 1 row per item)]
    O[overrides<br/>manual fixes]
    L[log and review_flags]
  end
  subgraph S3[3. Serve]
    D[Home counts]
    E[Dashboard]
    F[Search]
  end
  A --> B --> C
  O --> C
  B --> L
  C --> D & E & F
```

### 1. Data acquisition
Inventory lived in six hand-edited tabs. People typed specs as sentences, which is natural for
them but unusable for filtering:

| Raw text (fictional example) | What staff needed to ask |
|---|---|
| `Motor induksi 3 fasa Sample Brand, 15 HP (sekitar 11 kW), 4 kutub` | "motors around 11 kW" |
| `Pompa: inlet 3 in, outlet 2,5 in, debit 45 m3/jam, head 32 m` | "pumps with 3 inch inlet" |
| `Kondisi: sudah dites, rusak di bagian seal` | "what is broken?" |

The source stays editable by non-technical staff. It is **read, never modified**.

### 2. Cleaning and governance
A nightly batch rebuilds one flat `assets` table (see the [data dictionary](docs/data-dictionary.md)).

| Raw | Becomes |
|---|---|
| `15 HP (sekitar 11 kW)` | `power_kw = 11` |
| `inlet 3 in ... outlet 2,5 in ... 45 m3/jam` | `pump_inlet_in = 3`, `pump_outlet_in = 2.5`, `flow_m3h = 45` |
| `rusak di bagian seal` | `readiness = Rusak` |
| unreadable plate | empty value plus an entry in `review_flags` |

Quality is enforced, not hoped for (see [data quality](docs/data-quality.md)): duplicate keys,
missing columns or a sudden drop of more than 5% abort the run before anything is written;
unknown values are never guessed; manual fixes survive rebuilds through an `overrides` tab; removed
items are soft-deleted; every run is logged.

### 3. Serving
A web app (Apps Script `HtmlService`, free hosting) reads only the clean table:

- **Home:** one tile per group with item counts.
- **Dashboard:** condition of all items, per-group status, machine types, boiler capacity and fuel,
  motor power, valve sizes, locations. Rows are tappable and open the matching list.
- **Search:** typed filters plus free words, for example `motor 55 kw`, `valve 4 inci`,
  `pompa inlet 3`, `boiler 2 ton`. HP and kW are interchangeable (within 4%).

Access is behind a passcode with a failed-attempt limiter, and the page receives only the fields it displays.

## Data maturity: where this project sits

| Level | Description | Status |
|---|---|---|
| 0. Ad hoc | Free-text sheets, knowledge in people's heads | start |
| 1. Structured | Typed columns, one table, one key | done |
| 2. Governed | Validation gates, audit log, review flags, manual overrides, soft deletes | done |
| 3. Served | Dashboard and search for non-technical users | done |
| 4. Measured | Track data-completeness over time, usage analytics, alerting | next |
| 5. Integrated | Move to a real database and API, source-of-truth entry form | later |

Honest limits: parsers are tuned to one workshop's wording; a passcode is light protection
for non-sensitive data, not user accounts; the search is a weighted linear scan, fine for a
few hundred rows (an inverted index is the next step if it grows).

## Repository layout

```
apps-script/   Sync.gs (batch), Search.gs (search + stats), Index.html (UI)
sample-data/   fictional assets table
docs/          demo.html, data dictionary, data quality
tests/         node tests on sample data
tools/         build_demo.js (rebuilds docs/demo.html)
```

## Run the tests
```
node tests/search.test.js
node tools/build_demo.js     # rebuild the demo page
```

## Deploy your own
1. Create a source sheet and an empty clean workbook.
2. In the clean workbook: Extensions > Apps Script. Add `Sync.gs`, `Search.gs`, `Index.html`; set the two IDs at the top.
3. Project Settings > Script properties: add `PASSCODE`.
4. Run **Inventory sync > Dry run**, then **Run sync now**, then **Install nightly trigger**.
5. Deploy > New deployment > Web app (execute as you, access: anyone).

Adapt the source column names in `readSource_` and the regex parsers to your sheet.

## Privacy
No real inventory data, serial numbers, prices, photos, spreadsheet IDs or passcodes are in this
repository. The passcode lives in Apps Script properties, not in code.

Built with generative AI assistance; design decisions and testing were reviewed by the author.
