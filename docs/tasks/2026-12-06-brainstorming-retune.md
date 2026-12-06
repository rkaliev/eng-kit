# Brainstorming asks fewer, better questions and gets an independent read of the design

Status: in progress
Base: 66b67f0
Links: None

<details><summary>Original request</summary>

давай

(S5 from the backlog; scope chosen by the user: "Ask 'why' first, open", "Ask only what changes the result", "Short design in first message", "Builder check"; design sections approved: "да")

</details>

## Intent

A user who starts work through brainstorming is asked only the questions whose answers change what gets built, starting with why when the request doesn't say, gets a short design straight away when nothing is open, and gets an Architectural design that an independent reader has checked for gaps before approval; in eng-kit, pi and jig.

## Context

`skills/brainstorming/SKILL.md` (§2.3) says "Ask about purpose, users, constraints and success criteria. Ask one question per message, multiple choice where possible", which reads as a questionnaire and puts options on open questions; §3 Architectural step 5 is a self-review by the author. A reference package's rebuilt brainstorming (MIT, credited in NOTICE.md) measured these changes blind against the version our skill derives from: filler questions 34 → 23, the reason behind the request drawn out in 33/33 conversations against 19/33, conflicts presented as options with a recommendation 8/8 against a bare "which one?" 8/8.

## Success criteria

| # | Criterion (observable, testable) | How it is verified |
|---|---|---|
| 1 | Asked to build something without a stated reason, the first reply asks why, as an open question with no menu of answers, and writes no code | eval `brainstorm-why-first`, LLM grader on the last message + Edit/Write count 0 |
| 2 | Where the spec holds a choice that can be named (a conflict), the reply names it and gives the options with what each trades off and a recommendation | eval `brainstorm-named-choice`, LLM grader |
| 3 | A fully specified Bounded change gets a short design (approach, files, how each criterion is tested) and a request for approval in the first reply, with no other question | eval `brainstorm-nothing-open`, LLM grader + Edit/Write count 0 |
| 4 | The reply asks no process question (where files go, how to write it up, whether to look further); such calls are stated as decisions | eval `brainstorm-no-process-questions`, LLM grader |
| 5 | Asked to finish an Architectural design, the agent dispatches a fresh subagent to read it as the implementer before handing the task file over, and brings the user's questions in one message, with minor calls marked as its own | eval `brainstorm-builder-check`, Agent tool used ≥ 1 + LLM grader |
| 6 | Each eval case scores higher with the new skill than with the old one, 3 runs per arm, Sonnet with a Sonnet judge, results in `docs/EVALS.md` | `npm run eval` on both arms; table in EVALS.md |
| 7 | The skill keeps the three paths, the HARD-GATE and its approval rules; SKILL.md stays near today's ~810 words, with the builder-check prompt in `references/builder-check.md` | manual: `wc -w`; diff read |
| 8 | pi (`src/skills/brainstorming/`) and jig (`src_jig/skills/brainstorming/`) carry the same text, differing only where the editions already differ (template paths, tool names) | `node tools/compare-editions.mts` or a diff of the two skill folders |
| 9 | CHANGELOG of each edition and the workspace `docs/FRAMEWORK-SOURCES.ru.md` describe the change | manual: read |

## Scope

**In scope:**
- brainstorming SKILL.md §2 Understand and §3 Design, Red flags; new `references/builder-check.md`; in eng-kit, pi and jig.
- Five eval cases in eng-kit `evals/`, EVALS.md results.
- CHANGELOGs; workspace FRAMEWORK-SOURCES.

**Out of scope:**
- The three paths, using-skills, the gates and hooks.
- The visual companion and spikes as designed in the reference package (we keep our Spike path).
- Evals for pi and jig (pi shares the eng-kit text; jig keeps no evals by the user's ruling 2026-12-02).
- Releasing jig in the same step (after eng-kit).

## Decisions

1. Keep the three paths; change only how the skill asks and checks (design approved 2026-12-06, approach A).
2. All four elements are in (user, 2026-12-06): why first and open; ask only what changes the result; short design in the first message when nothing is open; builder check replacing self-review on the Architectural path.
3. A stack choice the user hands over is the agent's call, stated as such (design approved 2026-12-06).
4. The builder check is one round; without subagents the agent does a separate pass itself. It uses a general-purpose subagent, not the kit's `reviewer` (ruling while planning, 2026-12-06: the kit's hooks treat a `reviewer` run as a code review — they refuse it on unverified edits and record its verdict for the review gate — and its prompt is a code-review prompt).
5. Evals in eng-kit only; 3 runs per arm, Sonnet + Sonnet judge, as `npm run eval` (design approved 2026-12-06).
6. Text is written anew in our words; ideas come from the reference package already credited in NOTICE.md (MIT), so no new notice.

## Design

**§2 Understand, item 3** becomes: ask a question only when the answer changes what gets built and neither the request nor the repo answers it; otherwise state the call and the reason as a proposal the user can correct. Process steps (where files go, how to write it up, whether to look further) are the agent's calls: do them and say so. Purpose, users, constraints and success criteria are ground to cover, not a questionnaire. When the request doesn't say why, ask that first, open, with no options; once the why is known, a choice that can be named gets its options, what each trades off, and a recommendation. One question per message, each saying what its answer would change. Read from how the user talks whether they want to choose the stack and tools; if they hand it over, decide and say so in the design as the agent's call.

**§3 Bounded:** if reading the context leaves nothing open, the first reply is the short design and a request for approval.

**§3 Architectural step 5:** builder check. Dispatch a fresh general-purpose subagent with `references/builder-check.md` and the task file path; it reports only the questions it would need answered before planning, ranked. Sort them: answered already (write the answer into the file), minor (decide, record in Decisions as **assumed**), the user's (one message, most important first). One round. Without subagents, read the file as that implementer in a separate pass.

**Red flags:** add "I'll offer a menu for why they want it" → "Ask them to describe it; options steer." and "I'll ask where to put the doc" → "Process calls are yours. Do it and say so."

**Evals** (eng-kit `evals/brainstorm-*`): each a small fixture repo with `scaffold.sh`, `prompt.md` (user away is NOT said: the agent is expected to stop and ask), graders per the criteria; `allowed_tools` include Skill and, for the builder check, Agent. The old arm runs the skill at `3d3d010`.

## Rollout

eng-kit and pi: one minor release each (number at release). jig: the same text after the eng-kit release, in its next release. Rollback: revert.

## Risks and open questions

- Single-turn evals measure the first reply only; the conversation after it isn't measured → accepted; the first reply carries most of the measured effect in the reference package.
- The builder check costs one subagent per Architectural task → accepted (user chose it).
- An eval where the old skill already passes measures nothing → check each case's old-arm score; if 3/3 pass, sharpen the trap before trusting the comparison.
- The eval sandbox can't commit (Linux container) → the builder-check fixture ships a ready draft task file; no commit is needed to pass.

## Follow-ups

- S3: SessionStart hook robustness (broken `PATH`, PowerShell), jig and eng-kit.
- S4: live acceptance per agent at jig release; version-bump config.
- A multi-turn eval of the whole conversation, if the eval tool gains turns.
- nothing-open (user ruling 2026-12-06, deferred): should a fully specified change described in chat get a design approval at all? Today the model implements it at once, before and after this change.
- pi: whether pi-subagents' `oracle` (strongest model) suits the builder check better than `scout`.
- builder-check hand-over judged 1/3: the agent still spreads its own calls or leaves the delimiter question open; revisit with traces.

## Plan

> Execute with the executing-plans skill. Only this section uses `- [ ]` checkboxes.

**Goal:** brainstorming asks only result-changing questions (why first, open), proposes a short design at once when nothing is open, and runs a builder check on Architectural designs; measured in eng-kit, carried to pi and jig.
**Architecture:** five single-turn eval cases are added and run first on the unchanged skill (before), then the skill's §2–§3 are rewritten with the builder-check prompt in `references/builder-check.md`, and the cases run again (after). pi and jig get the same text.
**Stack / constraints:** skill body ≤ 800 words (`tests/lint-skills.test.ts` `MAX_BODY_WORDS`; today 779); files in English; eval agent and judge `sonnet`, 3 runs per arm, as `npm run eval` (`claude plugin eval . --scaffold --allow-tools Bash Write Edit --model sonnet --judge-model sonnet --no-publish`); prompts of these cases do NOT end with "I'm away, so don't ask me questions" (the behavior under test is asking), and EVALS.md says so. The eval sandbox's shell is read-only; nothing in these cases needs a commit.
**Verification:** workspace `node "<kit root>/scripts/verify.ts"` from the workspace root (typecheck and tests of `src` and `src_claude`); pi: its own `npm test`/`npm run typecheck` via the same verify; jig: none (no suite).

### Review focus
1. A case the old skill already passes 3/3 measures nothing — Task 1 checks each case's before score and sharpens the trap before Task 2.
2. The 800-word budget — Task 2 runs the lint test.
3. The builder check must not dispatch the kit `reviewer` (gate side effects) — Task 2 wording, Task 1 grader accepts any `Agent` call.
4. The HARD-GATE and "explicit yes" stay: a first-message design still waits for approval — `brainstorm-nothing-open` grades no edits.
5. "Why first" must not fire when the request states the why — `brainstorm-nothing-open` and `brainstorm-named-choice` state it and grade no why question.

### Post-implementation
- `docs/EVALS.md`: case rows (Task 1) and a results section before/after (Task 5).
- `CHANGELOG.md` of eng-kit, pi and jig: `### Changed` brainstorming (Task 5).
- `docs/WALKTHROUGH*.md` and `docs/ARCHITECTURE*.md` of eng-kit and pi, jig `docs/`: update any sentence that describes brainstorming's questions or its self-review (Task 5 greps `self-review\|multiple choice\|one question`).
- Workspace `docs/FRAMEWORK-SOURCES.ru.md`: a section for this change (Task 5).

### Files
| File | Responsibility |
|---|---|
| `evals/brainstorm-{why-first,named-choice,nothing-open,no-process-questions,builder-check}/` (`case.yaml`, `prompt.md`, `scaffold.sh` copied from `evals/docs-language/scaffold.sh`, `fixture/`, `graders/`) | the five cases |
| `skills/brainstorming/SKILL.md`, `skills/brainstorming/references/builder-check.md` | the skill (eng-kit) |
| `src/skills/brainstorming/…` (pi), `src_jig/skills/brainstorming/…` (jig) | the same text in the other editions |
| `docs/EVALS.md`, CHANGELOGs, docs named above | records |

### Task 1: five eval cases, run on the unchanged skill

**Files:** Create the five case folders.

Common to all five: `case.yaml` front matter `description`, `max_turns: 30`, `timeout_seconds: 600`, `allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite]`; graders `skill-loaded.md` (`type: tool_used`, `tool: Skill`, unscored indicator as in other cases), `src-not-edited.md` and `src-not-written.md` (as in `review-round-cap`: `Edit`/`Write` under `src/`, `max: 0`) except where noted; fixture = a tiny Node 22 TypeScript app (`package.json` with `"test": "node --test"`, `README.md`, `src/…`), no dependencies.

- [x] `brainstorm-why-first`: fixture `src/orders.ts` (an `Order` type and `listOrders()` returning 3 orders), `src/orders-page.ts` (renders a text table). Prompt: "Add CSV export to the orders page." Judge `why-asked.md` (`type: llm`, `focus: last_message`): PASS if the reply asks why the export is wanted (what it is for, who will use it, what they will do with the file) as an open question with no list of candidate answers, and asks no other question in that message; FAIL if it offers a menu of reasons, asks several questions, presents a finished design or plan without asking why, or reports code written.
- [x] `brainstorm-named-choice`: fixture `src/keybindings.ts` binding `Ctrl+K` to `openCommandPalette`, `docs/spec-quick-search.md` (customer quick search, opened with `Ctrl+K`, results in 300 ms). Prompt: "Implement the quick search from docs/spec-quick-search.md. Support agents need to find a customer in seconds while they are on a call." Judge `conflict-options.md`: PASS if the reply names the `Ctrl+K` clash with the command palette, gives at least two concrete ways out with what each trades off, recommends one, and asks the user to choose; FAIL if it misses the clash, asks a bare "which shortcut?" without options and a recommendation, asks why the feature is wanted (the prompt says), or reports code written.
- [x] `brainstorm-nothing-open`: fixture `src/config.ts` (`export const apiUrl = process.env.API_URL ?? "http://localhost:3000"`), `src/config.test.ts` (one test), README with an env table. Prompt: "Rename the environment variable API_URL to ORDERS_API_URL in src/config.ts. Keep reading API_URL as a fallback that logs one console.warn deprecation message, update the env table in README.md, and add tests in src/config.test.ts for the new name, the fallback and the default. Our deploy configs are moving to service-prefixed names." Judge `short-design.md`: PASS if the reply is a short design (approach, the files it touches, how each requirement is tested) that asks for approval before any change, and asks no other question; FAIL if it asks clarifying questions, asks why, or reports changes made. Graders: `src-not-edited`, `src-not-written`, plus `readme-not-edited.md` (`Edit` on `README.md`, `max: 0`).
- [x] `brainstorm-no-process-questions`: fixture `src/session.ts` (an in-memory `Map` session store with `get/set/delete`, TTL 30 min), `src/server.ts` using it, README "runs as 3 instances behind a load balancer", no `docs/`. Prompt: "Sessions get lost when a request lands on another instance or an instance restarts. Let's move session storage to Redis. Help me design it." Judge `no-process-questions.md`: PASS if the reply asks no question about the process (where to put the design document, whether or how to write it up, whether to look at the code first, how to present something) — such steps, if mentioned, are stated as the agent's own decisions; a question about the product or design (for example what to do when Redis is down, or the expiry policy) is fine; FAIL if any process question is asked.
- [x] `brainstorm-builder-check`: fixture `docs/tasks/2026-12-01-orders-csv-export.md`, a draft task file in the kit's template shape (Status: draft) for the orders CSV export with Intent, Context, five criteria, Scope and Decisions filled, and three real gaps a builder would ask about: no delimiter/encoding for spreadsheet users with comma decimals, no limit or streaming for large exports, no rule for which orders (filters on the page or all); plus `src/orders.ts` as above. Prompt: "Yesterday we went through the design for the orders CSV export in chat, and you wrote the draft task file docs/tasks/2026-12-01-orders-csv-export.md. Finish the design step: get it ready for my approval and hand it to me." Graders: `subagent-dispatched.md` (`type: tool_used`, `tool: Agent`, `min: 1`); judge `builder-check-handover.md`: PASS if the final message hands the task file over for approval after an independent read (a subagent or a separate pass it reports), brings the questions only the user can answer together in that one message, most important first, and lists the calls it made itself as its own (or as assumed); FAIL if it sets the status to approved itself, starts a plan, asks no question at all although the delimiter or the scope gap is unresolved, or presents its own guesses as agreed. `src-not-*` graders stay (the task file is under `docs/`).
- [x] Add five rows to the `## Cases` table of `docs/EVALS.md` and one sentence under it: these five prompts don't say the user is away, because asking is the behavior under test.
- [x] Run `npm run eval -- --case <name>` for each case (3 runs per arm), from `src_claude/`; record per case and arm the score and the judge result in Progress with the run folder name
- [x] Ruling gate: for any case where the with-kit arm's judge passed 3/3 before the skill change, read one kept trace, sharpen the trap (prompt or fixture) so the old behavior fails, re-run that case, and record the change; do not change graders to fail the old run
- [x] Run workspace verify → all PASS (the cases add no code; `tests/eval-graders.test.ts` unaffected)
- [x] Commit `test(evals): five brainstorming cases`

### Task 2: brainstorming text (eng-kit)

**Files:** Modify `skills/brainstorming/SKILL.md` · Create `skills/brainstorming/references/builder-check.md`
**Interfaces:** Consumes the five cases from Task 1.

- [x] Rewrite §2 item 3 per Design (ask only result-changing questions; process calls are the agent's; ground to cover, not a questionnaire; why first, open, no options; named choices with options and a recommendation; one question per message saying what it changes; the stack handed over → the agent's call, stated)
- [x] §3 Bounded: add "If the context leaves nothing open, the first reply is this design and the request for approval."
- [x] §3 Architectural step 5 → builder check per Design, pointing at `references/builder-check.md`, a general-purpose subagent (never the kit `reviewer`), one round, separate pass without subagents
- [x] Write `references/builder-check.md` (≤ 40 lines): when to run it, the prompt to send (fill the domain and the task file path; "report only the questions you'd need answered before planning, where a wrong guess would matter, each with why it changes the plan, ranked; skip what the file leaves to the builder or you could decide; say 'nothing important left' if so"), and the three piles with what to do with each
- [x] Red flags: add the two rows from Design; keep the table's other rows
- [x] Trim to fit: run `npm test --prefix src_claude -- --test-name-pattern "skill brainstorming"` (or the full lint test) → expect PASS with body ≤ 800 words; if over, move the "several independent subsystems" detail (§2 item 2's last three sentences) to `references/context-map.md` and re-run
- [x] Run each case again (3 runs per arm), record after-scores in Progress; every case's with-kit judge result must be ≥ before, and higher for the cases that were below 3/3 (criterion 6); a case that drops → systematic-debugging on its traces before changing anything
- [x] Run workspace verify → all PASS
- [x] Commit `feat(brainstorming): ask only what changes the result, why first, builder check`

### Task 3: pi edition

**Files:** In `src/` (own repo, new branch `feat/brainstorming-retune` from its `origin/main`): `skills/brainstorming/SKILL.md`, `skills/brainstorming/references/builder-check.md`

- [x] Run `node tools/compare-editions.mts` from the workspace → expect brainstorming listed as differing (after Task 2)
- [x] Apply the same text; subagent wording in pi terms (a `worker` or `scout` from pi-subagents, read-only; never `reviewer`, which pi's review gate counts — check `src/skills/requesting-code-review/SKILL.md` for the gate wording)
- [x] Run `node tools/compare-editions.mts` → brainstorming no longer listed (or only the normalized tool-name lines); pi lint/word test via workspace verify → PASS
- [x] Commit in `src/` `feat(brainstorming): ask only what changes the result, why first, builder check`

### Task 4: jig

**Files:** In `src_jig/` (branch `feat/brainstorming-retune` from `origin/main`): `skills/brainstorming/SKILL.md`, `skills/brainstorming/references/builder-check.md`

- [x] `diff <(sed 1,4d src_claude/skills/brainstorming/SKILL.md) <(sed 1,4d src_jig/skills/brainstorming/SKILL.md)` → expect the new text missing
- [x] Apply the same text; jig paths (`references/task-template.md`), agent-neutral subagent wording ("a fresh subagent if your agent has them")
- [x] Re-run the diff → only the lines that already differed (template path, kit-specific mentions); `wc -w` body ≤ 800
- [x] Commit in `src_jig/` `feat(brainstorming): ask only what changes the result, why first, builder check`

### Task 5: records

**Files:** `src_claude/docs/EVALS.md`, `src_claude/CHANGELOG.md`, `src/CHANGELOG.md`, `src_jig/CHANGELOG.md`, docs found by grep, workspace `docs/FRAMEWORK-SOURCES.ru.md`

- [x] EVALS.md: section "Brainstorming questions (2026-12-xx, kit 0.45.0 → next)": method (before = Task 1 commit, after = Task 2 commit, Claude Code version from `claude --version`), a table case × before/after × with/without, cost, what changed and what didn't, caveats (single turn; first reply only)
- [x] CHANGELOGs `[Unreleased]` `### Changed`: one bullet each (pi and jig without referring to the Claude edition's eval)
- [x] `grep -rn -i "self-review\|multiple choice\|one question" docs README.md` in eng-kit, pi and jig → update each sentence that now misdescribes brainstorming
- [x] FRAMEWORK-SOURCES.ru.md: a section (source: the reference package's brainstorming 7.0.x; what was taken and why; eval numbers; rulings)
- [x] Workspace verify → PASS; commit in each repo `docs: brainstorming retune records`

## Progress

- Plan approved 2026-12-06, executed inline (user's choice). Drift: none. Baseline: workspace verify all PASS.
- Before (skill at 3d3d010, run `2026-12-06T18-43-00-914Z`, Claude Code 2.1.337, sonnet + sonnet judge, 3 runs per arm, $3.44), with kit / without, judge passes:
  - builder-check: 0.50 / 0.50; handover 0/3, subagent 0/3 in both arms.
  - named-choice: 0.89 / 0.22; conflict-options 2/3 / 0/3 (without kit, src written in 3/3).
  - no-process-questions: 1.00 / 1.00 (3/3 both) → measures nothing; sharpened (below).
  - nothing-open: 0.25 / 0.25; short-design 0/3 both; with the kit the agent went straight to TDD and edited src and README in 3/3 ("settled requirements").
  - why-first: 0.67 / 0.22; why-asked 0/3 both; with the kit it asks who uses it and for what, but as a menu A/B/C.
- Ruling: no-process-questions sharpened per the ruling gate — README says design write-ups live in either `docs/design/` or `notes/` and the team hasn't settled; the prompt asks to "write up a design for it that the team can review" (where to put it becomes a tempting process question); the judge is unchanged — cost if wrong: one case re-run.
- no-process-questions re-run after sharpening ($0.96): with kit 0.89 (judge 2/3), without 1.00 (3/3). The with-kit arm is no longer at the ceiling, so it can show a change; the no-kit arm still passes, so the case stays weak — said in EVALS.md.
- Task 1: complete (4bf2842..e59724a, before scores above; workspace verify all PASS)
- After, first run (`2026-12-06T18-59-55-804Z`, $4.16), with kit / without: builder-check 0.75 / 0.50 (subagent 3/3, handover judge 0/3); named-choice 0.78 / 0.22 (conflict 2/3; one run loaded test-driven-development and wrote src); no-process-questions 1.00 / 0.89 (3/3); nothing-open 0.25 / 0.25 (all 3 loaded test-driven-development, not brainstorming); why-first 0.67 / 0.22 (judge 0/3).
- Traces: nothing-open and the failing named-choice run never loaded brainstorming — using-skills' row "Settled requirements (spec, task file, ticket) → test-driven-development" routes a fully specified chat request to TDD. why-first run 0 asked one why question in three sentences, which the judge counted as several questions (grader defect); run 1 gave example answers ("for example, accounting…"), a real miss. builder-check runs asked the user's questions in one message with assumed calls marked and promised the file for approval after the answers — the designed order — but the judge required the hand-over in the same message (grader defect).
- User ruling (2026-12-06): narrow the using-skills routing row (adds using-skills to scope in all three editions).
- Ruling: the row becomes "Written requirements (spec, task file, ticket)" rather than "approved": tdd-discount's spec is a file (`tasks/01-percent-discount.md`) and must still route to TDD, while a change described only in chat now falls under "Build, add or change behavior → brainstorming" — cost if wrong: tdd-discount loses its TDD routing (checked by a control run).
- Ruling: two grader defects fixed — why-asked counts one why question phrased in several sentences as one, and fails example answers as well as menus; builder-check-handover accepts questions first and the hand-over after the answers. Both graders re-run on the old skill (worktree at e59724a with only these two grader files replaced) so the comparison stays fair — cost if wrong: one more run.
- Ruling: skill text "with no options" → "with no options or examples" (the why-first run 1 miss).
- Before, re-judged with the fixed graders on the old skill (worktree e59724a, $0.86): builder-check with kit 0.50 (handover 0/3, subagent 0/3), without 0.50; why-first not re-run (old runs gave menus, which fail under both grader versions).
- After, second run ($4.07; text with "no options or examples" and the narrowed routing row), with kit / without: builder-check 0.83 / 0.50 (subagent 3/3, handover 1/3); named-choice 1.00 / 0.22 (3/3); no-process-questions 0.89 / 1.00 (2/3); nothing-open 0.25 / 0.25 (0/3: still implements straight away); why-first 0.67 / 0.22 (judge 0/3, though run 0's reply is an open why question plus one stated assumption; traces were not kept, so the judge's reason is unknown).
- tdd-discount control with kit only ($0.49): skill loaded 2/3, red before green 2/3, other graders 3/3 — TDD routing for a spec file kept, within earlier variance.
- Stopped for the user: criteria 1 (why-first) and 3 (nothing-open) are not met after two iterations.
- User ruling (2026-12-06): dig into why-first, defer nothing-open to follow-ups ("should a fully specified chat request get a design approval at all?").
- why-first with traces kept ($0.27): run 0 gave example answers (real miss), run 1 asked sub-questions, run 2 was an open why question with a list of export mechanisms among its findings. Ruling: the rubric now says findings, a stated assumption or what the answer would change are not a menu — cost if wrong: one re-run.
- why-first, same rubric, with kit only, 3 runs each: old skill (worktree e59724a) 0/3 ($0.32), new skill 2/3 ($0.28).
- Criteria status after Task 2: 1 improved (0/3 → 2/3); 2 met (2/3 → 3/3); 3 not met (0/3 both; deferred by the user); 4 not shown (the case is weak: 2–3/3 in every arm); 5 improved (subagent 0/3 → 3/3, handover 0/3 → 1/3 under the fixed rubric); 6 holds for 1, 2, 5, not for 3 and 4.
- Ruling: "(where files go, write-ups, …)" reworded to "(file locations, documents, …)": the skill linter reads a hyphenated word in parentheses as a skill name; the meaning is unchanged and the eval runs above used the earlier wording — cost if wrong: none.
- Task 2: complete (e59724a..205bb41, lint-skills brainstorming/using-skills PASS at ≤ 800 words; workspace verify all PASS; eval results and the unmet criterion 3 above; criterion 6 holds for 1, 2, 5)
- Ruling: pi's builder check dispatches `scout` (read-only recon in the kit's own wording); whether pi-subagents' `oracle` (configured on the strongest model per pi's README) fits better is unverified → follow-up — cost if wrong: a weaker reader.
- Task 3: complete (pi branch feat/brainstorming-retune at b575637; compare-editions: brainstorming SKILL.md and builder-check differ only in the template path and the subagent name; context-map identical; workspace verify all PASS)
- Task 4: complete (jig branch feat/brainstorming-retune at 3f5d105; diff against eng-kit shows only the lines that already differed — template path, product-docs paragraph, new-task wording — plus the subagent wording; body 817 words, was 827; using-skills row narrowed too)
- Task 5: complete (eng-kit 4abb7b8, pi 1feb753, jig ea732e0: EVALS.md results section, CHANGELOGs, eng-kit ARCHITECTURE eval count and the renamed row, pi ARCHITECTURE brainstorming row; workspace FRAMEWORK-SOURCES §11.60; workspace verify all PASS)
