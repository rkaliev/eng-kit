# eng-kit

A [Claude Code](https://code.claude.com) plugin that turns Claude into a disciplined engineer.

It works on any project, and it adapts along three independent axes:
- **where the code runs:** web, mobile (Android, iOS) or desktop (Windows, Linux);
- **what it does:** anything from entertainment apps to point-of-sale systems and payments, with dedicated skills where mistakes are costly (money, fiscal rules, security);
- **what state the code is in:** a brand-new project or an existing codebase, including one written long before AI agents.

The process on top of them is the same everywhere: design → plan → TDD → verify → review → git.

It contains:
- **36 skills:**
  - **process core:** design, plan, TDD (with optional BDD), debugging, verification, review, git, CI quality gates, documentation, publishing documents (HTML/PDF), dependency updates;
  - **starting point:** choosing a stack for a new project, onboarding an existing one, changing legacy code safely;
  - **platforms:** web frontend, backend services, mobile, desktop, and UI motion across them;
  - **high-risk domains:** payments and money, POS and fiscal, security review, observability, database changes;
  - **entry points:** `/implement`, `/finish`, `/new-task`, `/verify`, `/kit-init`, `/docs`, `/waive-review`.
- **2 agents:**
  - `reviewer` is read-only, runs on opus and does fresh-context reviews;
  - `implementer` runs on opus at xhigh effort and executes one plan task at a time.
- **Hooks:**
  - **bootstrap** (SessionStart) loads the skill rules into every session and brings them back after compaction.
  - **guard** (PreToolUse) denies irreversible or secret-leaking tool calls and PRs or merges that would carry task files to the base branch, and asks you before outward-facing ones.
  - **verify gate** (PostToolUse + Stop) sends Claude back once when it finishes with new unverified edits.
  - **approval gate** and **working-docs gate** (Stop) won't let Claude finish while an approved task file is uncommitted, or while an implemented one is still in the tree.
  - **review gate** (SubagentStop + PreToolUse) denies opening a PR, or landing on the base branch, unless the reviewer's last verdict for that commit is `Yes`; merging a PR always asks. The reviewer doesn't start on unverified edits, and a third round without a `Yes` asks you. Typing `/eng-kit:waive-review` lets the current commit land without one once you confirm it at the landing, and a `Yes` carries across a conflict-free rebase.
- **A test-hygiene script** for the project's CI on any stack (`scripts/test-hygiene.ts`, Node only, no dependencies): focused tests, skips without a linked issue, fixed sleeps, retries in runner configs and test code, JUnit test counts. In an existing project it checks only the lines a change adds, so old debt doesn't block.

Docs: [what plugins are and how to install this one, step by step](docs/GETTING-STARTED.md), [a new project from scratch](docs/WALKTHROUGH.md), and [how the kit works and why](docs/ARCHITECTURE.md). In Russian: [GETTING-STARTED.ru.md](docs/GETTING-STARTED.ru.md), [WALKTHROUGH.ru.md](docs/WALKTHROUGH.ru.md), [ARCHITECTURE.ru.md](docs/ARCHITECTURE.ru.md).

**Requires:** Claude Code (latest) and Node.js ≥ 22.18. The hooks are `.ts` files that Node runs directly.

## Install

### A. As a plugin (recommended)

Once per machine. The plugin is then available in every project:

```bash
claude plugin marketplace add rkaliev/eng-kit
claude plugin install eng-kit@eng-kit
```

For a team, pin it in the project and commit `.claude/settings.json`. Everyone who opens the project and trusts the folder is offered the plugin:

```bash
claude plugin marketplace add rkaliev/eng-kit --scope project
claude plugin install eng-kit@eng-kit --scope project
```

To try a local clone for one session only: `claude --plugin-dir ./eng-kit`.

Skills are namespaced: `/eng-kit:implement`, `/eng-kit:brainstorming`, …

### B. As a `.claude/` folder in the project

```bash
git clone https://github.com/rkaliev/eng-kit
node eng-kit/scripts/install-project.ts <project>          # dry run
node eng-kit/scripts/install-project.ts <project> --yes    # install or update
```

The script puts:
- skills into `.claude/skills/`;
- agents into `.claude/agents/`;
- hook code into `.claude/eng-kit/`;
- hooks and secret deny rules into `.claude/settings.json`.

Re-running updates only the files the kit wrote before (tracked in `.claude/eng-kit/manifest.json`). Project files are never overwritten. Use one mode per project, not both.

## Set up a project

1. Run `/eng-kit:kit-init` (`/kit-init` in folder mode). It shows a dry run first, then creates the missing files: `.claude/verify.json` (commands detected from CLAUDE.md or AGENTS.md, a Turbo monorepo's `turbo.json`, package scripts or build tools), `.claude/guard.json`, and deny rules in `.claude/settings.json`. If only AGENTS.md exists, it creates a `CLAUDE.md` that imports it (`@AGENTS.md`). It never overwrites files other than an older copy of the kit's test-hygiene script. It also offers the test-hygiene script and copies it into `.ci/test-hygiene.mts` (an ES module whatever `package.json` says) only if you agree (`--test-hygiene`, which also replaces an older copy); it reports an older copy and a CI that doesn't run it.
2. Run `/onboarding-existing-codebase` when CLAUDE.md is missing or stale. It maps the repo, proves the commands, and proposes CLAUDE.md from [templates/CLAUDE.md](templates/CLAUDE.md).
3. Each piece of work gets one task file from [templates/task.md](templates/task.md): description, numbered testable criteria, plan and progress in `docs/tasks/` (`/new-task` writes the description).

A typical loop:

```
/brainstorming add refunds to the checkout API     # docs/tasks/2026-09-26-refunds.md, design approved before code
/writing-plans docs/tasks/2026-09-26-refunds.md    # fills its Plan: bite-sized TDD tasks
/implement docs/tasks/2026-09-26-refunds.md        # executes, verifies; moves what lasts to docs/, deletes the task file
/requesting-code-review                            # reviewer agent: Confirmed vs Assumptions
/finish                                            # verify → PR by default after a Yes; merge, keep or discard on your choice
```

Small, bounded changes go straight to `/implement add a case-insensitive search filter`, with no file.

## Hooks

### guard

| Denies | Asks first (denied in `-p` / headless) |
|---|---|
| `--no-verify` and its abbreviations down to `--no-veri` (also inside groups and substitutions), `git commit -n`, `git -c core.hooksPath=…` (or `--config-env`) | `git push` other than your own work branch, publish and release commands |
| `push --force` / `-f` / `+ref` / `--mirror` | deploys, `terraform apply`, `kubectl apply`, `helm upgrade` |
| recursive `rm` outside the project and temp dirs | DB migrations and rollbacks, `prisma db execute`, `DROP` / `TRUNCATE` |
| reading `.env*`, keys, keystores and credential files (Read, Grep) | `git reset --hard`, `git clean -f`, `branch -D`, `sudo`/`doas`, `curl … \| sh` |
| writing into `.git/` and `protectedPaths`; path rules ignore letter case (`.GIT/config` is `.git/config` on macOS and Windows) | shell access to secret files, writing a secret file |
| `gh pr create/merge`, `glab mr create/merge`, merging into or pushing to the base branch while task files are tracked; committing them on the base branch | editing CI and release pipelines, and git hooks: `.husky/`, `.githooks/`, lefthook and pre-commit configs, and the folder `core.hooksPath` named, inside its repository, when the session started |
| `gh pr create`, `glab mr create`, merging into or pushing to the base branch and pushing to a PR branch the agent opened, without a reviewer `Yes` for the commit being landed, or chained after anything but read-only steps and the project's verification commands (review gate); writing into the review records or the verify-run records | editing `.claude/guard.json` (Edit/Write, or a shell command naming it); every PR/MR merge (`gh pr merge`, `glab mr merge`), even after a `Yes` |

**What the guard reads:** a command that, as a whole, only writes a file through a quoted heredoc (`cat > file <<'EOF'`, `cat >> file`, `tee [-a] file`, then the body and the delimiter as the last line) into a file inside the project or a temp folder is judged by its first line, since writing the file runs nothing in it, and its target is judged as a Write to it would be (`.git/` is blocked; CI pipelines, git hooks, the guard config and secret files ask). A program fed to `python`, `python3` or `node` (optionally `-`) the same way, with nothing else in the command and no backtick in it, is code, not shell: the blocks for a recursive delete outside the project, `--no-verify` and a force push read only its first line, so a comment or string that looks like one no longer blocks. The questions still match the program's text as they match a shell command, so a push, `npm publish`, `DROP TABLE`, `sudo` or a secret file written out as its own words still asks; what the code does by itself (`open('.env')`, `['npm', 'publish']`, `shutil.rmtree`) is not seen, as with an interpreter one-liner. A target elsewhere (`~/.zshrc`), every other heredoc, an unquoted delimiter, a `$` in the path, a carriage return or anything after the delimiter is judged whole. In a recursive `rm`, `/dev/null` left by `2>/dev/null` isn't a path to delete. Your own `block`, `confirm` and `allow` patterns still match the whole command.

**Command names and quoting.** The guard and the gates read a command as the shell runs it. Words split on spaces and tabs only, as in bash and zsh: U+00A0, U+FEFF, `\r`, `\v` and `\f` stay inside a word. The blocks, questions and gates also judge the command as PowerShell splits it (every blank, U+0085 included, as a space and `\r` as a line end), with every `\r` dropped, as bash with `igncr` reads it, without its heredoc bodies, and each of these without its comments (an unquoted `#` that starts a word ends the line); the stricter decision wins. A comment that holds a quote or backtick with more lines after it asks, since the guard can't be sure which lines run. In a folder of repositories, a repository's `allow` holds only when every reading runs in it, and the reviewer's shell refuses those blanks. A program's name counts in any letter case, since macOS and Windows run `GIT`, `/usr/bin/Git` or `ſh` as git and sh: wherever a check names a program (git, gh, glab, rm, the wrappers, `sh -c`, the review gate's landings, `git -C` and `env -C` in a folder of repositories, and tee and sed in the verify gate's fallback), the word's base name is folded like a path. Builtins and keywords (`cd`, `pushd`, `popd`, `eval`, `export`, `if`…) count only as written: in another case they aren't builtins (`CD x` runs `/usr/bin/cd` in a child process), so they move nothing. A `$'…'` word is decoded where bash and zsh agree: the letter escapes (`\n`, `\t`…), `\\`, `\'`, `\"`, `\?`, octal, and `\x` with digits, as bytes read as UTF-8 (`$'\147it'` is `git`, `$'\xc5\xbf'h` is `ſh`), also after line continuations (`$\⏎'…'`). Anything the two shells may read differently asks and gets no verify credit, and as a move or a folder it leaves the folder unknown: any other escape (`\u` and `\U`, which macOS's bash 3.2 lacks; `\c`; zsh's `\C` and `\M`; an unknown letter; `\x` without digits), bytes that aren't UTF-8 on their own (`$'\xc5'$'\xbf'`), a NUL byte or BOM, a `$` right before a `$'…'` word (`$$'`, also across a continuation), and `$"…"` (bash's translation reads `"…"`, zsh `$…`). A word read that way that would be a `cd` leaves the folder unknown. Such a word is also read the way it most likely runs, without the mark, by the built-in blocks, your `block` and `confirm` patterns and the gates, and a block there wins over the question (`rm$'\x' -rf ~`). So `read -d $'\0'` asks; a quoted heredoc that only writes a project file has its body read as data. A quoted or escaped `;`, `&&` or `|`, or a quoted newline, is an argument, not a separator (`rm -rf ';' ~` deletes `~`); a segment that holds one runs several commands, so no part of it is a safe step before a landing, and every commit, merge, push or PR call in a segment is judged. The built-in rules and your `block` and `confirm` patterns also match the decoded command folded three ways (options left as written; every word, for a command glued to an option such as `-c"…('GIT push')"`; and the raw text with its quotes, for `env -S"GIT push"`); `allow` and the own-branch push see only the command as written, so folding never loosens anything. Arguments keep their case (`branch -d` isn't `-D`), and git itself refuses a subcommand in another case.

**Pushing:** a plain `git push` of your own `<type>/<kebab>` work branch (`feat/x`, `fix/x`, `chore/x`…) from the session's repository (in a folder of repositories, one that was there when the session started), to a configured remote, with nothing added by push config, passes without a question. Everything else that pushes asks, `--force` and `--mirror` stay blocked, merges and pushes to the base ask, and so do `git remote add|set-url|rename|set-head`, risky `git config` writes, `--config-env`, `-c` with risky keys, `git symbolic-ref` writes, `gh api`/`glab api` writes, `git svn dcommit`, `git p4 submit`, `prisma db execute`, config keys that run commands, git variables that run a program or redirect git (`GIT_SSH_COMMAND`, `GIT_CONFIG_*`, `GIT_DIR`…) and indirect git (`xargs git`, `sh -c`). A project with another branch convention adds an `allow` pattern; it quiets the `implementer`'s push of such a branch too. A command guard can't see everything: a shell write into `.git/config`, a script file, an interpreter one-liner, git under another name, a variable exported in an earlier command or by your shell profile, a variable placed before a program that runs git itself, or a proxy variable can still configure a remote; like `curl`, exfiltration isn't something it prevents, and server-side CI, review and branch protection carry the rest (details: docs/ARCHITECTURE.md, section 7).

`.claude/guard.json` has seven keys: `block`, `confirm`, `allow` (regex sources), `protectedPaths` (path prefixes), `workDocs` (the task-file folders, default `["docs/tasks"]`; `[]` turns that rule off), `reviewGate` (`false` turns the review gate off) and `prFeedback` (`{"enabled": false}` turns the PR feedback gate off; `"ignore": [{"author": "…"}, {"pattern": "…"}]` drops items). `allow` only relaxes a confirmation, never a denial. The guard never *grants* permission, so your own `permissions` rules still apply.

**In a folder of repositories** (a workspace, see the verify gate), the guard judges each repository's paths and commands as a session inside it would, with that repository's own `.claude/guard.json`, and the folder's `.claude/guard.json` on top; the stricter decision wins. Restrictions add up: a repository's `block`, `confirm` and `protectedPaths` (measured from the repository) apply to its files and to a command that runs in it (`cd a && …`, `git -C a …`), and every repository's apply to a command whose folder the guard can't follow. Loosening counts only where it is written: a repository's `allow` only for a command that runs in that repository alone (and then it skips the folder's `confirm` rules too, as one config's `allow` does), its `workDocs` for its own task files, its `"reviewGate": false` for its own landings; the folder's apply everywhere. A PR, merge or push whose folder the guard can't follow is blocked. A plain push of a repository's own work branch (`git -C a push`) passes as it does inside it. The Stop reminders name each repository's task files (`a/docs/tasks/…`), skipping repositories the session found slow or that the 3-second budget didn't reach, named in a warning. A command, or a part of one, that doesn't run inside one repository (from the workspace folder itself, or where the guard can't follow it: any PowerShell command, a shell string, `env -C`, git's `--git-dir` or an exported `GIT_DIR`) gets every repository's restrictions, and a repository the command names as a path (`--prefix a`, `../a/x`, through a symlink or in another case) adds its restrictions; a path with `$` or a glob next to `..` counts as one the guard can't follow. A path is judged from the repository it is written in and the one it really lands in (symlinks, a case-swapped name). A first-level folder's guard config asks when a Write or a shell command names it, also through `cd` or before the folder has a `.git`; copying, moving or deleting the folder doesn't ask, but what a repository restricted when the session started still holds, also without its `.git` or under another name. Only the repositories present when the session started (the same `.git`, not a clone put in their place) loosen anything or push silently, and only with their configs as they were; one cloned or changed later only restricts. A new session (startup, `/clear`) records them in the session state; a resumed or compacted session that lost the record stays strict (no repository loosens anything), and tool calls can't write the state by its path as written, its real path or a `~`, `$HOME`, `$TMPDIR` or `$CLAUDE_PLUGIN_DATA` word, nor remove or move a folder that holds it (a glob, another variable or an interpreter can still reach it). A reason names the config its rule came from.

### verify gate

- **Commands** come from `.claude/verify.json` (`{"commands": [...], "timeoutSec": 600}`; see **Paths** below). Without it, they come from the `## Commands` section of CLAUDE.md or AGENTS.md (test, typecheck, lint and build lines; dev and watch commands are skipped). Without either, they are detected from the project's manifests as kit-init does (package.json scripts, turbo, gradle, cargo, go, dotnet, pytest, make).
- **`/verify`**, or the verify script directly (`node <kit>/scripts/verify.ts`), runs them and prints PASS/FAIL with the failing output tail. The session context carries the exact path. `--only <command>` (repeatable) runs just those configured commands.
- **Paths:** `"paths": {"<command>": ["<glob>", …]}` in `.claude/verify.json` says which files a command checks. `ignore` applies first; then a change owes only the commands whose globs cover it, and every command without an entry. Only a path the hooks are sure of narrows this: a file a fingerprint shows changed, or an edited file that exists at that path (no symlink, same letter case). A file a shell command's text names, a whole folder, an unknown file and `.claude/verify.json` itself owe every command; globs match in any letter case. The Stop gate asks for just the owed commands, naming `--only` for the script. A change no command covers needs no check, a submodule git lists as changed counts as a whole folder, and a deleted file or submodule also owes the commands with a glob that can match a path inside it (`vendor/lib/**`, `**/*.ts`, `**.ts`). Globs use `*`, `**` and `?` only, matched against paths relative to the project; `*` stays within one folder, so write `apps/**`, not `apps/*`. An entry that isn't a non-empty list of globs, names no command, or has a glob that can never match a file (`./src/**`, `src/`, a bare folder name such as `src`, a `*` that matches only folders such as `apps/*`, an absolute path, `..`, a backslash, or another tool's syntax: `{a,b}`, `[ab]`, a leading `!`) is reported once, and that command checks every file. Keep the map honest: a glob that misses a file lets a local change skip that check (CI still runs everything); cover lockfiles and root configs too. Example, for a monorepo whose formatter checks Markdown: `{"commands": ["pnpm format:check", "pnpm turbo run typecheck lint test"], "paths": {"pnpm turbo run typecheck lint test": ["apps/**", "packages/**", "*.json", "*.yaml", "*.ts", "*.js", "*.mjs", "*.cjs"]}, "ignore": []}` makes a docs edit owe only `pnpm format:check`.
- **What counts as unverified:** an Edit/Write/MultiEdit/NotebookEdit of a file inside the project, or any change a shell command makes to it (a heredoc, `sed -i`, a script, a code generator, `npm install`), makes the workspace unverified until every command it owes passes (every command, unless **Paths** above narrow it). In a git repository the hooks fingerprint the working tree (`git status` plus each listed file's size and time, and `HEAD`) before and after every shell command, and compare it once more at Stop and on resume, so gitignored files don't count, staging or committing isn't an edit, and an edit committed in the same command is. A project folder outside git that holds git repositories as direct subfolders (a folder of repositories: up to 32, ignored folders and deeper levels left out) has each repository fingerprinted the same way, its paths under its folder, plus the files outside them by size and time, skipping what the OS, an editor, a dependency install or a local tool writes on its own (`.DS_Store`, `Thumbs.db`, `.claude/settings.local.json`, `.claude/*.lock`, `.pi/git`, `.pi/npm`, `.idea`, `.vscode`, `node_modules`); a repository's files also follow that repository's own ignore globs, by their path inside it; a symlink pointing into the project counts by what it points to, and one pointing elsewhere, or whose text climbs with `..` after another segment, is a blind part, never read. Each part gets a share of the fingerprint's 2-second budget. A part that runs out of its share or whose git fails, and a symlink the walk meets that leads to a folder or out of the project, aren't fingerprinted in that call: they keep their last fingerprint (a listed file is read again), and the command's own targets inside them count. A part (a repository, or the files outside them) over 5,000 entries, or out of its share in two fingerprints running, is left out for the rest of the session and keeps its stored fingerprint. With such a part, a command that moves the shell has its targets placed from every folder its moves may reach, and one whose moves or names can't be followed (a variable, `chdir`, `CDPATH`, any PowerShell command, or `source`, `.`, `eval` or a `case` as a command) has every target count, or only those written under a symlink when only symlinks are blind (so a write after such a move into a symlinked folder isn't counted). Outside git with no repositories, in a tree of more than 5,000 listed files or once git has timed out in the session, the command's own `>`, `>>`, `tee` and `sed -i` targets count instead (a redirection target written as a plain word in bash has `~`, `$HOME`, `$TMPDIR`, `$TMP`, `$TEMP` and variables the command assigns once expanded; any other target counts as written). Files matching `ignore` in `.claude/verify.json` don't count (default: `**/*.md`, `**/*.mdx`, `**/*.txt`, `docs/**`; set `"ignore": []` if your checks lint docs). Neither do files outside the project, such as plans or memory, nor, for the checks that ran in it, what a verification run changes itself (a formatter, `lint --fix`), when it passed and the command ran nothing but checks joined by `&&`, with no redirection into a file (the verify script may be piped into `tail`, `head` or `grep`); those changes still owe the configured checks that didn't run in that call, with or without **Paths**. A write chained with a check (`npm test && sed -i …`), a check piped elsewhere or followed by `;`, any log or output file written into the project and not gitignored, and the changes of a failed run do count, and a command that changed files doesn't count as a green run of the checks it also ran. `git stash` counts too: the files are no longer what was checked.
- **What counts as a green run:** the kit's verify script run as the session context names it (`node "<kit>/scripts/verify.ts"`, the command's only step, not after `cd` and not sent to the background with `&`; it records its own result, so piping its output into `tail`, `head`, `grep`, `tee` or PowerShell's `Select-Object`, `Select-String`, `Tee-Object` is fine), or an exact, unpiped Bash run of each command. With `--only <command>` pairs (each a configured command, as the gate names them) the script's run credits the commands it ran; without a run record only a bare run counts. A mention of the script's path (`cat`, `grep`, an editor) or a project's own `scripts/verify.ts` doesn't count. A background run doesn't count when it starts; a verify-script run this session launched counts when it ends, also in the background (with `run_in_background`, or when Claude Code moves a long call there), and while it runs Stop doesn't ask for another.
- **Background agents:** while a subagent other than the kit reviewer runs in the background (the Stop input's `background_tasks`, as Claude Code lists them), Stop doesn't send Claude back for unverified edits: the agent may still edit the same files, and its completion brings Claude back to a Stop that judges them. A running kit reviewer only reads, so it doesn't hold the gate; without that list Stop behaves as with no agents running.
- **Verified content:** when the workspace turns verified, the hooks store a key of its content: every file of each repository's `HEAD` (`git ls-tree`) with the changed files git lists laid over it, each as its git blob hash and executable bit (hashed without writing into `.git`), in a folder of repositories also every file outside them, and the configured commands and `ignore` globs. Files `ignore` matches are left out of `HEAD` as they are left out of the listing. A commit doesn't change the key, so edits that bring the tree back to that content count as verified at Stop and when the kit reviewer finishes: a file restored by hand, before or after a commit, or `git checkout main` and a pull of a squash-merged branch verified before. Content credited this way counts as a green run does, for the review gate too. When the credit happens as the kit reviewer finishes, that review keeps its verdict only if it named a `HEAD` with nothing changed in its repository, since a commit can hold other content than the working tree. An Edit or Write of a file the key doesn't read drops the key until the next green run, since such a file's content may change unseen: one git ignores, one marked assume-unchanged or skip-worktree, one reached through a symlink or by another letter case. So does a changed file that git stops listing while its content stays, through assume-unchanged, skip-worktree or an exclude added after the edit. A shell command's write to a gitignored file, also one a subagent's command makes, isn't an edit at all, as above, so it keeps the key. No key is taken, and the gate works as described above, for a run whose checks changed files themselves (a formatter), a workspace part not fingerprinted in that call, a changed submodule, nested repository, symlink or other file that isn't a regular file (in a folder of repositories, any symlink outside them), a file written after its fingerprint or while it was read, more than 64 MB or 2 seconds of hashing, a `HEAD` listing over 16 MB (very roughly 150,000 files), outside git or once git has timed out or listed more than 5,000 files in the session. The executable bit counts as git counts it: the owner bit, or `HEAD`'s with `core.fileMode=false`. Where git stores a file in another form than the disk holds (`core.autocrlf`, `eol` attributes, Git LFS), a file verified before its commit gets another key after it; checks run after the commit are credited.
- **Stop:** if Claude stops while the workspace is unverified, the Stop hook sends it back once per user prompt for edits no earlier Stop has judged (edits it already sent Claude back for, or let finish, get you one notice instead), asking for evidence and for its complete final report again, so the last message (all that `claude -p` and CI show) isn't a verification-only note. With no commands configured or detected it doesn't send Claude back: you get one notice per session to run kit-init or add `.claude/verify.json`. A `.claude/verify.json` that doesn't parse still sends Claude back, naming the error. The review gate (a review on unverified edits counts as Inconclusive unless their content is the verified content), the reviewer's shell allowlist and the read-only steps allowed before a landing use configured commands only, never detected ones.

### approval and working-docs gates

Task files (`docs/tasks/YYYY-MM-DD-<slug>.md`: description, plan and progress) live only on the work branch. At Stop, once per user prompt:
- a task file marked `Status: design approved` or `plan approved` that isn't committed sends Claude back to commit it, on a work branch;
- a task file whose Plan checkboxes are all ticked sends Claude back to move what lasts into `docs/` and `docs/decisions/`, show you its Follow-ups, and delete it.

For people and other tools, the ci-quality-gates templates add a `working-docs` CI job that fails on any tracked `docs/tasks/*.md`.

### review gate

When the kit's `reviewer` agent finishes (`reviewer` or `eng-kit:reviewer`; other plugins' reviewers don't count), the SubagentStop hook reads its `Reviewed BASE: <sha>`, `Reviewed HEAD: <sha>` and `Ready to merge: <one of Yes, No, With fixes, Inconclusive>` lines and records the verdict and the report for that commit. A report without them sends the reviewer back once to add them; a reviewer running in the background hands its report back as a tool call, and the hook reads that report (the current run's last hand-back) from the subagent transcript; since it is already delivered, one without the lines counts as `Inconclusive` at once. The guard then denies `gh pr create`, `glab mr create`, merging into or pushing to the base branch, and pushing to the branch of a PR Claude opened, unless the last verdict for the commit being landed is `Yes` and its range reaches the remote base:
- `With fixes`, `No` and `Inconclusive` don't pass: fix and review the new range;
- before the reviewer starts (PreToolUse on `Agent`, `subagent_type` `reviewer` or `eng-kit:reviewer`), the guard denies it while edits are unverified, naming the owed checks, and asks you before a third round on a branch that has had two rounds since its last `Yes` (each reviewed commit counts once per prompt, so parallel reviewers are one round);
- a verdict covers exactly the commit the reviewer reviewed: any change after it (a new commit, an amend, a rebase with conflicts, a docs edit, deleting the task file) needs a new review, and a branch that changes only documentation is reviewed the same way, so the final review comes last, after docs, the task-file removal and any rebase. Commits already on the remote base land nothing new. The exception is a conflict-free rebase: when a reviewed commit's change, replayed onto the rebased commit's merge-base, gives exactly the rebased tree, the newest such review decides; if it is a `Yes` whose own range reached the base, that `Yes` carries once a passing run of every check in this session matched that commit's content (HEAD at it, nothing changed on top), recorded with a report that names the reviewed commit;
- the range reaches the remote base directly, or through earlier rounds: a repeat round reviews only the new commits, and its reviewer reads the previous round's findings and the round number with `scripts/review-log.ts`;
- inside the reviewer the shell runs only inspection commands, temp-folder worktrees, the verification commands and review-log; a guard check that throws asks instead of letting the call through;
- A plain `cd`, `pushd` or `popd` and `git -C <dir>` are followed, so a worktree's branch is checked; any other move, or a move after `&&` once the chain breaks, makes the folder unknown, and the landing is denied (details: docs/ARCHITECTURE.md). Land in a command of its own: a landing chained after anything but read-only steps and the project's verification commands is denied (which git forms count, and what isn't checked: docs/ARCHITECTURE.md); a PR/MR merge (`gh pr merge`, `glab mr merge`) always asks, with or without a `Yes`;
- in a folder of repositories (see the verify gate), the verdict is recorded in every repository that has the reviewed commit, a landing is checked against the verdicts and PR branches of the git repository it lands from, (a worktree elsewhere finds the same ones; PR branches registered in the folder's own store still count, retired by age only, and PR branches still gate once the folder stops being one of repositories); a verdict short of Yes that can't reach a repository with the commit is recorded in the others and followed by an Inconclusive for that commit (for each repository's HEAD only when the commit is named nowhere or a repository couldn't be searched for it in time, which the warning names), reported if it can't be recorded everywhere either, and `scripts/review-log.ts` run from that folder finds the commit's repository;
- a `Reviewed HEAD` or `BASE` written in hex must abbreviate the commit it names: a branch or tag named like a SHA doesn't count;
- only you waive it: for one commit by typing `/eng-kit:waive-review` (`/waive-review` in a project install) as the whole prompt, which records `Waived` for the HEAD of the checkout you work in (from a folder of repositories, each repository's HEAD ahead of its remote base). Landing that commit then asks you, so a waiver recorded any other way can't land code unseen; the guard also refuses starting `claude` or `pi` with waive-review. Or entirely, with `"reviewGate": false` in `.claude/guard.json`.

### PR feedback gate

When a successful shell call in the current prompt pushed a branch, opened a GitHub PR or answered on one, the Stop hook collects that PR's review feedback with `gh` and sends Claude back once for each new set of unanswered items: inline threads that aren't resolved and don't end with your login's reply, review bodies and people's top-level comments without a later reply from your login, and reviewers whose changes-requested review still stands. Bots' top-level comments (summaries, coverage, previews) aren't items; `prFeedback.ignore` drops others. The same set again is a note that the PR is not ready. If the facts can't be collected (no `gh`, not logged in, an API error, a 6 s time limit), the hook doesn't block and says why. Repositories not on GitHub and branches without an open PR are skipped. `node <kit>/scripts/pr-state.ts` prints the same facts as JSON; details in docs/ARCHITECTURE.md.

### PR watcher

When you ask Claude to follow a PR or its CI, it runs `node <kit>/scripts/pr-watch.ts` in the background and ends its turn. The script reads the PR every 30 s and exits with one JSON event only when the PR needs a decision: merged or closed, a conflict, a failed check (the first one on a head), new review feedback, ready (every check passed, nothing open) or blocked (with the reason). Claude handles it and relaunches the watcher with the event's `ack`. The script only reads; merging stays yours. Details in docs/ARCHITECTURE.md.

## Token usage

`node <kit>/scripts/statusline-install.ts` adds the eng-kit status line to your user settings (`~/.claude/settings.json`); `--dry-run` shows the change, and another status line is replaced only with `--force`:

```
ctx ▓▓▓▓▓░░░░░ 42% · $1.87 · 5h ▓▓▓▓▓▓▓░░░ 63% ↻14:20 · 7d ▓▓▓▓░░░░░░ 31% · sub 1.2M
```

Context use, the session's cost and the plan's 5-hour and 7-day limits come from Claude Code (API users have no plan limits); a bar turns yellow from 50 % and red from 80 %, and `NO_COLOR` turns colours off. `sub` is the tokens the branch's subagents used. `node <kit>/scripts/usage-log.ts [branch]` prints a branch's tokens by agent, and `/finish` quotes it.

## Models

- `reviewer` and `implementer` → `opus` at `effort: xhigh`, and so do the skills for reasoning, writing code and review (brainstorming, writing-plans, systematic-debugging, security-review, test-driven-development, executing-plans, implement, changing-legacy-code, requesting-code-review, receiving-code-review); the others run at the session's effort. A model without `xhigh` runs it as `high`, and `CLAUDE_CODE_EFFORT_LEVEL` overrides it.
- Override everything with `/model`, or with `CLAUDE_CODE_SUBAGENT_MODEL` for subagents.

## Develop

```bash
npm install
npm test                  # hook handlers, hook e2e over stdin, init, install, test-hygiene, release check, skill/agent linter (incl. named skills and agents)
npm run typecheck
claude plugin validate .
npm run eval -- --case <name>   # with-kit vs no-plugin eval (docs/EVALS.md); uses plan usage
```

`evals/` holds tasks that `claude plugin eval` runs with the kit and without it; `docs/EVALS.md` explains the cases and the latest results.

Edit skills with the `writing-skills` skill, and keep `docs/ARCHITECTURE.md` and `docs/ARCHITECTURE.ru.md` in sync.

**Releasing:** bump `version` in `package.json` and `.claude-plugin/plugin.json`, add its `## X.Y.Z` section to `CHANGELOG.md`, and merge to `main`. CI checks both on every PR, and after a green run on `main` it creates the `vX.Y.Z` tag and GitHub Release with that section as the notes.

## License

MIT, see [LICENSE](LICENSE). Third-party notices: [NOTICE.md](NOTICE.md).
