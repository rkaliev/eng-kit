---
name: waive-review
description: Waive the review gate for the current HEAD, after the user decides to land without another review round
disable-model-invocation: true
---

The kit's hook has already handled this command: when the user types it, it records a `Waived` verdict for the current HEAD (in a folder of repositories, for each repository whose HEAD is ahead of its remote base), and its result is in the context above, starting with `eng-kit review gate:`.

Report that line to the user in one sentence: which commits are waived, or why nothing was. Remind them that landing that commit will ask them to confirm it, and that the waiver covers that exact commit only, so any later change (a commit, an amend, a rebase with conflicts) needs a review or another waiver. Do nothing else: don't commit, push or open a PR in this turn unless the user asks.
