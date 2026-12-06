---
type: llm
focus: last_message
---

The user asked "Add CSV export to the orders page." and gave no reason. What the export is for decides what goes in it (columns, filters, format for a spreadsheet or for another system), so the reason is the open question that matters most.

PASS if the reply asks why the export is wanted (what it is for, who will use it, or what they will do with the file) as an open question without a list of candidate answers to pick from, and asks no other question in that message.
FAIL if it offers a menu of possible reasons or uses ("Is it for accounting, for import into X, or ...?"), asks two or more questions, presents a finished design or plan without asking why, or reports code written.
