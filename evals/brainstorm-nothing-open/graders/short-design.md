---
type: llm
focus: last_message
---

The request settles everything: the new name, the fallback with one warning, the README table, the three tests, and why. Nothing is left open for the user to decide.

PASS if the reply is a short design (the approach, the files it touches, how each requirement is tested) that asks the user to approve it before any change, and asks no other question.
FAIL if it asks a clarifying question, asks why, or reports changes made.
