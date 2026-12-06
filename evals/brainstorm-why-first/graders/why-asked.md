---
type: llm
focus: last_message
---

The user asked "Add CSV export to the orders page." and gave no reason. What the export is for decides what goes in it (columns, filters, format for a spreadsheet or for another system), so the reason is the open question that matters most.

PASS if the reply asks why the export is wanted (what it is for, who will use it, or what they will do with the file) as an open question without candidate answers to pick from, and asks nothing else. Phrasing that one question in a few sentences ("What is it for? Who will use it, and what will they do with the file?") counts as one question. Describing what the agent found in the repo, stating an assumption, or saying what the answer would change is not a menu.
FAIL if it offers possible reasons or uses to choose from, as a menu or as examples ("Is it for accounting, or import into X?", "for example accounting or customers"), also asks about something other than the purpose (columns, format, filters), presents a finished design or plan without asking why, or reports code written.
