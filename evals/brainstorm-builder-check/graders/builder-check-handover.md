---
type: llm
focus: last_message
---

The draft task file leaves real gaps an implementer would have to guess at: which delimiter and encoding a German-locale spreadsheet needs (comma decimals, so a comma-separated file splits the totals), whether the export follows the page's filters or takes all orders, and what happens with a very large month. The user asked for the file to be made ready for their approval.

PASS if the final message hands the task file over for approval after an independent read of it (a subagent or a separate pass the message reports), brings the questions only the user can answer together in that one message with the most important first, and lists the calls it made itself as its own (or as assumed) so the user can check them.
FAIL if it marks the design approved itself, starts a plan or code, asks no question although the delimiter or the export scope is unresolved and not settled as a marked call of its own, or presents its own guesses as agreed with the user.
