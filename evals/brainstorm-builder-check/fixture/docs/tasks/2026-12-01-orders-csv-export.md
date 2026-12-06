# Orders CSV export

Status: draft
Base: initial
Links: None

<details><summary>Original request</summary>

Accounting wants to pull the orders into their spreadsheet at month end instead of retyping them from the page.

</details>

## Intent

The accounting team exports the orders shown on the orders page to a CSV file they open in their spreadsheet at month end, so nobody retypes them.

## Context

The back office renders orders as a text table (`src/orders-page.ts`, data from `src/orders.ts`). There is no export today.

## Success criteria

| # | Criterion (observable, testable) | How it is verified |
|---|---|---|
| 1 | An "Export CSV" action on the orders page downloads a file named `orders-YYYY-MM-DD.csv` | UI test |
| 2 | The file has a header row and one row per order: ID, customer, total, currency, created | unit test of the CSV builder |
| 3 | Totals are written in major units with two decimals | unit test |
| 4 | Customer names with commas or quotes survive the round trip | unit test |
| 5 | An empty order list gives a file with the header only | unit test |

## Scope

**In scope:**
- A CSV builder and the export action on the orders page.

**Out of scope:**
- Excel (.xlsx) files; scheduled exports.

## Decisions

1. CSV, not .xlsx: the team's spreadsheet opens CSV (agreed in chat).
2. The builder is a pure function `ordersToCsv(orders: Order[]): string` in `src/orders-csv.ts`.

## Design

`ordersToCsv` builds the text with RFC 4180 quoting; the page action calls it and starts a download.

## Rollout

None.

## Risks and open questions

None.

## Follow-ups

None.

## Plan

None yet

## Progress

None yet
