# Product Bulk Update via XLSX

A compact NestJS service that lets an admin bulk-update products by uploading an
XLSX file. It demonstrates a pattern I reach for whenever a single request kicks
off a large, I/O-bound batch: **validate synchronously, process asynchronously,
and make the worker idempotent.**

## The flow (and why it's shaped this way)

```
        ┌─────────────┐   upload .xlsx    ┌──────────────────────┐
 admin ─┤  POST       ├──────────────────▶│  BulkUpdatesService   │
        │  /products/ │                   │  • parse rows         │
        │  bulk-update│                   │  • validate each row  │
        └─────────────┘                   │  • create job + rows  │
              ▲                            │  • bad rows → FAILED  │
              │ jobId                      │  • good rows → Kafka  │
              │                            └───────────┬──────────┘
              │                                        │ emit per valid row
              │                          topic: products.bulk-update.row
              │                                        ▼
        ┌─────┴───────┐                    ┌──────────────────────┐
        │  GET        │                    │  BulkUpdatesConsumer  │
        │  /products/ │   poll status      │  • idempotency check  │
        │  bulk-update│◀───────────────────│  • update product     │
        │  /:jobId    │                    │    (in a transaction) │
        └─────────────┘                    │  • record row result  │
                                           │  • refresh job status │
                                           └──────────────────────┘
```

1. **Sync validation, immediate feedback.** Parsing and per-row validation are
   cheap, so they happen inside the request. A row with a blank price or a
   non-numeric quantity is marked `FAILED` on the spot — it never makes a
   pointless round-trip through Kafka just to be rejected.

2. **Async processing for the expensive part.** The actual product writes are
   I/O-bound and a file can have thousands of rows. We publish one Kafka message
   per valid row and return the `jobId` immediately, so the HTTP request stays
   fast and the work is processed by a consumer that can scale and fail
   independently of the web tier. (A synchronous loop would tie up the request,
   couple throughput to the HTTP timeout, and lose all progress on a crash.)

3. **Row-level resilience.** Every row is its own unit of work — its own DB
   record and its own Kafka message. One bad row (missing SKU, DB error) is
   caught, recorded against that row with a human-readable reason, and the rest
   of the file proceeds untouched.

4. **Idempotent consumer.** Kafka is at-least-once: after a rebalance or a crash
   between the DB write and the offset commit, the same row can be redelivered.
   The consumer first checks the row's status and skips anything already
   `SUCCESS`/`FAILED`, so a redelivery can't re-apply a stale write or double a
   count. The job's aggregate counts are *recomputed* from the rows table rather
   than incremented, which is idempotent for the same reason.

5. **Product write in a transaction.** `ProductsService.applyBySku` wraps the
   lookup + write in `sequelize.transaction(...)` with a row lock. Behaviour on
   an unknown SKU depends on the per-upload **mode**:
   - `update` (default): throws `NotFoundException`, which the consumer records
     as a per-row `FAILED` — this run only touches products that already exist.
   - `upsert`: creates the product instead, so a file can seed new SKUs.

   Because messages are keyed by SKU, all rows for one new SKU land on the same
   partition and process in order, so an upsert's create-then-update sequence
   can't race with itself.

## Spreadsheet format

First sheet, with a header row. Columns are matched by name (order-independent,
case-insensitive):

| sku      | name        | price | quantity | unit |
|----------|-------------|-------|----------|------|
| SKU-001  | Widget      | 9.99  | 100      | pcs  |
| SKU-002  | Gadget      | 19.50 | 40       | pcs  |

## How to run

Prerequisites: **Docker** + Docker Compose (this is the only requirement for the
one-command path below). For the no-Docker path you'll also need **Node.js 20+**
and your own Postgres and Kafka.

```bash
docker-compose up --build
```

This starts `postgres`, `zookeeper`, `kafka`, and the `app`. The app waits for
Postgres and Kafka to report **healthy** before booting, so a cold start doesn't
crash-loop on connection-refused. Tables are auto-created on boot. No `.env` is
needed for this path — Compose injects the container config.

Once it's up, the service listens on **http://localhost:3000** and interactive
API docs (Swagger UI) are at **http://localhost:3000/docs**.

Then (ready-made sample files ship in [`testdata/`](testdata/) —
`products-valid.xlsx` is all-valid, `products-mixed.xlsx` has some bad rows):

```bash
# Upload a file (update-only: unknown SKUs fail)
curl -F "file=@testdata/products-valid.xlsx" http://localhost:3000/products/bulk-update
# → { "jobId": "…", "status": "PROCESSING", "mode": "UPDATE", "totalRows": 25 }

# Upload in upsert mode (unknown SKUs are created instead of failing)
curl -F "file=@testdata/products-valid.xlsx" "http://localhost:3000/products/bulk-update?mode=upsert"

# Poll status
curl http://localhost:3000/products/bulk-update/<jobId>
# → { "jobId":"…","status":"COMPLETED_WITH_ERRORS","mode":"UPDATE","totalRows":25,"successRows":23,"failedRows":2 }
```

> Note: in the default `update` mode this sample only touches existing products,
> so seed a few `Product` rows (matching the SKUs in your file) before uploading
> — or use `?mode=upsert` to let the file create them.

### Local dev (without Docker)

Needs Node.js 20+ and a Postgres and Kafka broker you can reach.

```bash
npm install
cp .env.example .env   # edit to point at your local Postgres + Kafka
npm run start:dev      # watch mode; use `npm run start` for a one-off run
```

All variables in `.env.example` (`PORT`, `DB_*`, `KAFKA_BROKERS`) are required —
the app validates them at boot and fails fast with a clear message if any are
missing or malformed. Tip: you can run just the infra from the compose file
(`docker-compose up postgres kafka`) and point `.env` at `localhost`.

## Project layout

```
src/
  bulk-updates/
    bulk-updates.controller.ts   # HTTP only: file upload + status endpoint
    bulk-updates.service.ts      # parse, validate, create job, publish to Kafka
    bulk-updates.consumer.ts     # thin Kafka consumer: idempotency + orchestration
    dto/bulk-update-row.dto.ts   # class-validator row contract
    dto/upload-query.dto.ts      # ?mode= query-param contract
    dto/job-response.dto.ts      # Swagger response shapes
    types/bulk-update.types.ts   # enums + Kafka message contract
    models/                      # BulkUpdateJob, BulkUpdateRow (sequelize-typescript)
  products/
    products.service.ts          # update-by-SKU inside a transaction
    models/product.model.ts
```

## Out of scope for this sample (would add in production)

These are deliberately left out to keep the sample readable. Each is a real
concern I'd address in a production system:

- **Dead-letter queue + retry/backoff for consistently-failing rows.** The
  consumer currently records a hard failure and commits the offset (so a poison
  row can't block the partition forever). In production I'd route transient
  failures to a retry topic with exponential backoff and send terminal failures
  to a DLQ for inspection — that's a meaningful amount of topic/config wiring
  that would obscure the core flow here.
- **Auth & permissions.** No authn/authz on the upload endpoint. Bulk-editing
  the catalogue is obviously an admin-only action and would sit behind a guard.
- **Kafka consumer-group scaling considerations.** The consumer group is set up
  to scale horizontally, but real tuning — partition count vs. consumer count,
  rebalance strategy, `max.poll` / processing-time limits, lag monitoring — is
  deployment-specific and out of scope for a single-broker sample.
- **XLSX template schema versioning.** Columns are matched by name, but there's
  no versioned template contract. In production I'd version the template so an
  older spreadsheet layout is rejected with a clear message rather than
  silently misread.
- **Observability / metrics on job processing.** No metrics, tracing, or
  structured job-progress events. I'd emit per-job throughput, failure-rate, and
  consumer-lag metrics so operators can see a stuck or degrading job.
- **Migrations.** Uses Sequelize `synchronize` for a one-command demo; a real
  service would use versioned migrations instead of auto-sync.
