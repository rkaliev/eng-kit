# Brainstorming asks fewer, better questions and gets an independent read of the design

Status: design approved (2026-12-06)
Base: 3d3d010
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
| 5 | Asked to finish an Architectural design, the agent dispatches a fresh reviewer as the implementer before handing the task file over, and brings the user's questions in one message, with minor calls marked as its own | eval `brainstorm-builder-check`, Agent tool used ≥ 1 + LLM grader |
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
4. The builder check is one round; without subagents the agent does a separate pass itself.
5. Evals in eng-kit only; 3 runs per arm, Sonnet + Sonnet judge, as `npm run eval` (design approved 2026-12-06).
6. Text is written anew in our words; ideas come from the reference package already credited in NOTICE.md (MIT), so no new notice.

## Design

**§2 Understand, item 3** becomes: ask a question only when the answer changes what gets built and neither the request nor the repo answers it; otherwise state the call and the reason as a proposal the user can correct. Process steps (where files go, how to write it up, whether to look further) are the agent's calls: do them and say so. Purpose, users, constraints and success criteria are ground to cover, not a questionnaire. When the request doesn't say why, ask that first, open, with no options; once the why is known, a choice that can be named gets its options, what each trades off, and a recommendation. One question per message, each saying what its answer would change. Read from how the user talks whether they want to choose the stack and tools; if they hand it over, decide and say so in the design as the agent's call.

**§3 Bounded:** if reading the context leaves nothing open, the first reply is the short design and a request for approval.

**§3 Architectural step 5:** builder check. Dispatch a fresh reviewer with `references/builder-check.md` and the task file path; it reports only the questions it would need answered before planning, ranked. Sort them: answered already (write the answer into the file), minor (decide, record in Decisions as **assumed**), the user's (one message, most important first). One round. Without subagents, read the file as that implementer in a separate pass.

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

## Plan

None yet

## Progress

None yet
