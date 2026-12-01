/**
 * Hook handlers as pure functions: hook input JSON in, hook output out.
 * `hooks/hook.ts` wires them to stdin/stdout; tests call them directly.
 *
 * - SessionStart: loads the using-skills rules into the session (bootstrap).
 * - PreToolUse: guard, which denies irreversible or secret-leaking calls, task files reaching the base
 *   branch and code reaching it without a passing review, and asks before outward-facing ones.
 * - PostToolUse / PostToolUseFailure: the verify tracker (edits make the workspace unverified; green runs clear it),
 *   and the PR branches a successful call touched (the PR feedback gate's trigger).
 * - SubagentStop: records the kit reviewer's verdict for the commit it reviewed (the review gate's stamp).
 * - Stop: the verify gate, the approval gate (an approved design or plan must be committed) and the working-docs gate
 *   (implemented task files must be deleted), at most one reminder each per user prompt; and the PR feedback gate
 *   (unanswered review items on a GitHub PR this prompt touched), once per new set of open items.
 * - PreToolUse on Agent: a kit reviewer doesn't start on unverified edits, and a third round without a Yes asks.
 * - UserPromptSubmit: re-arms the gates for the new prompt, and records the user's waive-review command.
 */
import { spawnSync } from "node:child_process";
import { prTriggered } from "./ci.ts";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, join, posix, relative, resolve } from "node:path";
import { readProjectJson } from "./config.ts";
import { checkFeedback, feedbackConfig, MAX_CHECKED } from "./pr-feedback.ts";
import { readWatchRecord, watchSettled } from "./pr-watch.ts";
import { approvalReminder, taskFileReminders, taskFileWarning } from "./approvals.ts";
import { commandMatches, commandsUnder, owedCommands, resolveFastCommands, resolveIgnore, resolveVerifyCommands, resolveVerifyPaths, UNKNOWN_FILE } from "./commands.ts";
import { checkCommand, checkPath, otherReadings, ownBranchPush, tokenize, type GuardConfig, type GuardDecision } from "./patterns.ts";
import { type VerifiedAt, branchRounds, checkFastLanding, checkGateFiles, checkReview, checkReviewDispatch, checkReviewerCommand, checkWaiverLaunch, parseReview, recordReview, notePr, recordVerdict, reviewedHead, settlePr, holdBack, touchedPrs, waiveReview } from "./reviews.ts";
import { resolveModes } from "./modes.ts";
import { canonical, projectRepos } from "./repos.ts";
import { guardBaseline, guardScope, hooksPaths, repoIn, scopedConfig, scopedPath, strictest, type GuardBaseline } from "./scope.ts";
import { heredocs, stripRedirects } from "./shell.ts";
import { loadState, pruneStates, readRun, readRunStart, saveState, type RunRecord, type RunStart, type SessionState } from "./state.ts";
import { appendSessionSnapshot, appendUsage, readTranscriptUsage, total, type Tokens } from "./usage.ts";
import { verifyTimeoutSec } from "./verify-run.ts";
import { checkWorkDocs, currentBranch, WORK_DOC_DIRS, workDocsReminder } from "./workdocs.ts";
import { callChangesSplit, cleanAt, commitTree, contentKey, ignoredPath, KEY_BUDGET_MS, keyCovers, keyCoversAll, trackedChanges, ignoreFilter, treeFingerprint, verificationOnly, type Tree } from "./worktree.ts";

export interface HookInput {
	hook_event_name?: string;
	session_id?: string;
	cwd?: string;
	source?: string;
	tool_name?: string;
	tool_input?: Record<string, unknown>;
	stop_hook_active?: boolean;
	agent_id?: string;
	agent_type?: string;
	tool_use_id?: string;
	last_assistant_message?: string;
	prompt_id?: string;
	transcript_path?: string;
	agent_transcript_path?: string;
	/** Stop and SubagentStop: the background tasks still running, as Claude Code lists them (see `agentsAtWork`). */
	background_tasks?: unknown;
	/** UserPromptSubmit: the text the user typed, as typed (a slash command too, before Claude Code expands it). */
	prompt?: string;
}

export interface HookEnv {
	/** Kit root: the plugin root, or `.claude/eng-kit` in a project install. */
	root: string;
	/** Project root (`$CLAUDE_PROJECT_DIR`), falls back to the input's cwd. */
	projectDir: string;
	stateDir: string;
	/** Where the verify script records its runs (tests override it). */
	runsRoot?: string;
	/** Where review stamps live (tests override it). */
	reviewsRoot?: string;
	/** Where the token ledger lives (tests override it). */
	usageRoot?: string;
	/** The `gh` binary the PR feedback gate runs (tests override it; default `gh` from PATH). */
	gh?: string;
	/** Where PR watch records live (tests override it; lib/pr-watch.ts). */
	watchRoot?: string;
}

export interface HookResult {
	/** JSON written to stdout. */
	output?: Record<string, unknown>;
	/** Written to stderr (shown in verbose mode / debug log). */
	warning?: string;
}

export const BOOTSTRAP_MARKER = "eng-kit:using-skills bootstrap";
const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);
/** The kit reviewer: `eng-kit:reviewer` as a plugin, `reviewer` in a project install. */
const REVIEWER = /^(eng-kit:)?reviewer$/;
/** A command that may push or open a PR/MR (for the one-time notice under `checks: "ci"` without commands). */
const SENDS = /\b(git\s+(\S+\s+)*push|gh\s+pr\s+create|glab\s+mr\s+create)\b/;
/** The waive-review command as the user types it: the plugin name, or the project-install one. */
const WAIVE_COMMAND = /^\/(eng-kit:)?waive-review\s*$/;
const IMPLEMENTER = /^(eng-kit:)?implementer$/;
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

export function verifyScriptCommand(root: string): string {
	return `node "${join(root, "scripts", "verify.ts")}"`;
}

/**
 * One hook call from raw stdin to what `hooks/hook.ts` prints and its exit code. A crash while handling
 * PreToolUse asks the user (with the error) rather than exiting 1, which Claude Code treats as a non-blocking
 * error that lets the call through. Other events keep exit 1: they gate nothing at that moment.
 */
export function respond(raw: string, makeEnv: (input: HookInput) => HookEnv, handler: (input: HookInput, env: HookEnv) => HookResult = handle): { stdout: string; stderr: string; code: 0 | 1 } {
	let input: HookInput | undefined;
	try {
		input = JSON.parse(raw || "{}") as HookInput;
		const result = handler(input, makeEnv(input));
		return { stdout: result.output ? JSON.stringify(result.output) : "", stderr: result.warning ? `${result.warning}\n` : "", code: 0 };
	} catch (err) {
		const stderr = `eng-kit hook failed: ${(err as Error).stack ?? err}\n`;
		if (input?.hook_event_name !== "PreToolUse") return { stdout: "", stderr, code: 1 };
		const permissionDecisionReason = `eng-kit guard failed: ${(err as Error).message ?? err}. It could not check this call, so it asks instead of letting it through.`;
		return { stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason } }), stderr, code: 0 };
	}
}

export function handle(input: HookInput, env: HookEnv): HookResult {
	switch (input.hook_event_name) {
		case "SessionStart":
			return sessionStart(input, env);
		case "PreToolUse":
			return withConfigNote(preToolUse(input, env), input, env);
		case "PostToolUse":
		case "PostToolUseFailure":
			return postToolUse(input, env);
		case "SubagentStop":
			return subagentStop(input, env);
		case "Stop":
			return stop(input, env);
		case "UserPromptSubmit":
			return userPromptSubmit(input, env);
		default:
			return {};
	}
}

function sessionStart(input: HookInput, env: HookEnv): HookResult {
	pruneStates(env.stateDir);
	// The baseline the verify gate compares shell commands against; a resumed or compacted session first counts what
	// changed since its last fingerprint.
	bestEffort(() => trackTree(env, input.session_id ?? ""));
	// The workspace repositories that may loosen the guard: those there now, once per session.
	// Only a new session takes it: a resumed or compacted one that lost it stays strict (no repository loosens anything).
	if (input.source === undefined || input.source === "startup" || input.source === "clear") bestEffort(() => takeBaseline(env, input.session_id ?? ""));
	// The git hooks folders only add questions, so any session that lacks them takes them, a resumed one too.
	bestEffort(() => takeHooksPaths(env, input.session_id ?? ""));
	// Plugin: <root>/skills. Project install: skills sit in .claude/skills next to .claude/eng-kit.
	const file = [join(env.root, "skills"), join(env.root, "..", "skills")]
		.map((dir) => join(dir, "using-skills", "SKILL.md"))
		.find((f) => existsSync(f));
	if (!file) return { warning: `eng-kit: using-skills not found near ${env.root}` };
	// Skills a user starts by hand (kit-init, implement…) carry the plugin prefix only in plugin mode.
	const command = file.startsWith(join(env.root, "skills")) ? "/eng-kit:<name>" : "/<name>";
	const raw = readFileSync(file, "utf8");
	const body = (/^---\r?\n[\s\S]*?\r?\n---\r?\n([\s\S]*)$/.exec(raw)?.[1] ?? raw).trim();
	const additionalContext = `<EXTREMELY_IMPORTANT>
${BOOTSTRAP_MARKER}

The using-skills skill is already loaded below for this session. Follow it; do not load it again.
Kit root: ${env.root}
Kit verify script: \`${verifyScriptCommand(env.root)}\`
Kit commands the user types: \`${command}\`

${body}
</EXTREMELY_IMPORTANT>`;
	return { output: { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } } };
}

/** Stop's task-file reminders stop visiting workspace repositories after this long (the hook timeout is 10 s). */
const TASK_FILE_BUDGET_MS = 3000;

/** A PreToolUse that has already spent this long takes no snapshot: the decision must arrive within the hook timeout. */
const SNAPSHOT_BUDGET_MS = 2000;

function preToolUse(input: HookInput, env: HookEnv): HookResult {
	const started = Date.now();
	const warnings: string[] = [];
	/** One-time news for the user, sent as a `systemMessage`. */
	let notice: string | undefined;
	const tool = input.tool_name ?? "";
	// A read is judged by the session folder's secret rules alone: the session state and the repositories only matter to
	// shell calls and edits.
	if (tool === "Read" || tool === "Grep") {
		const loaded = loadGuardConfig(env.projectDir);
		const path = String(input.tool_input?.file_path ?? input.tool_input?.path ?? "");
		// The secret rules see the path as written and where it really leads (a symlink to `.env`).
		const target = resolve(input.cwd || env.projectDir, path);
		const read = path ? strictest(checkPath("read", target, env.projectDir, loaded.config), checkPath("read", canonical(target), env.projectDir, loaded.config)) : { action: "allow" as const };
		return respondTo(read, loaded.warnings);
	}
	if (tool === "Agent") return REVIEWER.test(String(input.tool_input?.subagent_type ?? "")) ? reviewDispatch(input, env) : {};
	if (!SHELL_TOOLS.has(tool) && !EDIT_TOOLS.has(tool)) return {};
	// No baseline (lost, unwritable, never taken): no repository loosens anything or pushes silently (lib/scope.ts).
	const session = loadState(env.stateDir, input.session_id ?? "");
	// The session folder's config and, in a workspace, each repository's own (lib/scope.ts).
	const scope = guardScope(
		env.projectDir,
		(root) => {
			const loaded = loadGuardConfig(root, root === env.projectDir ? GUARD_FILE : `${relative(env.projectDir, root)}/${GUARD_FILE}`);
			warnings.push(...loaded.warnings);
			const hooks = session.hooksPaths ?? {};
			return Object.hasOwn(hooks, root) ? { ...loaded.config, hooksPath: hooks[root] } : loaded.config;
		},
		GUARD_FILE,
		session.guardBaseline ?? {},
	);
	const config = scope.config;
	const args = input.tool_input ?? {};
	const cwd = input.cwd || env.projectDir;
	let decision: GuardDecision;

	if (SHELL_TOOLS.has(tool)) {
		const command = String(args.command ?? "");
		// Where the command starts decides a PR's branch; the result only confirms it (see postToolUse).
		if (input.tool_use_id) notePr(env.projectDir, input.tool_use_id, command, cwd, env.reviewsRoot);
		// Inside the kit reviewer the shell is for inspection only (Claude Code names the subagent in the input).
		// PowerShell isn't parsed for it at all: the allowlist is written for a POSIX shell.
		const reviewer = !REVIEWER.test(input.agent_type ?? "")
			? undefined
			: tool === "PowerShell"
				? { action: "block" as const, reason: "The reviewer is read-only: its PowerShell calls aren't checked, so they are refused. Use Bash for inspection commands." }
				: checkReviewerCommand(command, cwd, resolveVerifyCommands(env.projectDir, { detect: false }).commands, env.root);
		const powershell = tool === "PowerShell";
		decision = reviewer ?? checkCommand(command, env.projectDir, scopedConfig(command, cwd, scope, powershell), cwd, process.env, (target) => scopedPath("write", target, scope));
		// The implementer hands its commit back; the coordinator pushes after review. Any reading a shell may run
		// (otherReadings) counts, as in the push exemption; a block stays a block.
		const ownPush = () => [command, ...otherReadings(command)].some((text) => ownBranchPush(text, cwd, process.env, env.projectDir));
		if (decision.action !== "block" && IMPLEMENTER.test(input.agent_type ?? "") && ownPush()) {
			decision = { action: "confirm", reason: "The implementer doesn't push; the coordinator does after review." };
		}
		const workDocs = config.workDocs ?? WORK_DOC_DIRS;
		// A workspace repository's own task-file folders, else the session folder's.
		const workspace = scope.repos.size === 0 ? undefined : { cwd, repos: [...scope.repos.keys()].map((dir) => basename(dir)), dirsFor: (repo: string) => scope.repos.get(repo)?.workDocs ?? workDocs, powershell, slow: session.slowParts };
		if (decision.action !== "block") decision = checkWorkDocs(command, env.projectDir, workDocs, workspace) ?? decision;
		if (decision.action !== "block") decision = checkGateFiles(command, cwd, env.projectDir, GUARD_FILE, scope.kind !== "repo", env.stateDir) ?? decision;
		if (decision.action !== "block") decision = checkWaiverLaunch(command) ?? decision;
		// The gate modes are the session folder's (a workspace repository's own keys don't count).
		const modes = loadGuardConfig(env.projectDir).config;
		if (decision.action !== "block" && config.reviewGate !== false) {
			const waived = (checkout: string) => scope.repos.get(repoIn(scope, checkout) ?? "")?.reviewGate === false;
			const options = { missing: "block" as const, waiver: 'one commit by typing /eng-kit:waive-review, which then asks at its landing; or entirely with "reviewGate": false in .claude/guard.json', verify: resolveVerifyCommands(env.projectDir, { detect: false }).commands, waived, workspace: scope.repos.size > 0, powershell, repoOf: (dir: string) => repoIn(scope, dir), verifiedAt: (where: string, sha: string) => verifiedAt(env, input.session_id ?? "", where, sha), prWithoutYes: modes.review === "server" || modes.checks === "ci" };
			decision = checkReview(command, cwd, env.projectDir, options, env.reviewsRoot) ?? decision;
		}
		// The gate modes check the commit a push or a new PR sends: the fast tier under checks: ci, every check under
		// review: server alone (the server reviews, but nothing unchecked leaves).
		if (decision.action !== "block" && (modes.checks === "ci" || modes.review === "server")) {
			const ci = modes.checks === "ci";
			const { commands } = resolveVerifyCommands(env.projectDir);
			const tier = ci ? resolveFastCommands(env.projectDir, commands).fast : commands;
			const sessionId = input.session_id ?? "";
			const gate = checkFastLanding(command, cwd, {
				fastAt: (where, sha) => sentAt(env, sessionId, where, sha, ci),
				verifyLine: `\`${verifyLine(env.root, commands, tier)}\` as a command of its own`,
				label: ci ? "Fast checks" : "Checks",
				rest: ci ? " CI runs the rest." : "",
				verify: resolveVerifyCommands(env.projectDir, { detect: false }).commands,
				powershell,
			});
			if (gate?.action === "block" || (gate && decision.action === "allow")) decision = gate;
			else if (gate) decision = { action: "confirm", reason: `${decision.reason} Also: ${gate.reason}` };
			else if (commands.length === 0 && SENDS.test(command) && !session.fastNoticed) {
				notice = `eng-kit: ${ci ? "checks: ci" : "review: server"}, but no verification commands are configured here, so a push is checked by nothing locally.`;
				bestEffort(() => saveState(env.stateDir, sessionId, { ...loadState(env.stateDir, sessionId), fastNoticed: true }));
			}
		}
	} else {
		const path = String(args.file_path ?? args.notebook_path ?? "");
		decision = !path ? { action: "allow" } : inState(env, resolve(cwd, path)) ? STATE_WRITE : scopedPath(tool === "Write" ? "write" : "edit", resolve(cwd, path), scope);
	}

	// The working tree before a shell call the guard allows, so its result can name what this call changed. Only
	// then, within a budget and never failing: a question or a denial must not wait for git. A call without a snapshot
	// is compared with the last tree and is never exempt.
	if (SHELL_TOOLS.has(tool) && decision.action === "allow" && Date.now() - started < SNAPSHOT_BUDGET_MS) {
		bestEffort(() => trackTree(env, input.session_id ?? "", input.tool_use_id ?? ""));
	}
	// A run of the verify script may end in the background; its record then counts only for the launch noted here,
	// once Claude Code reports the call (a permission rule or another hook may still deny it).
	if (SHELL_TOOLS.has(tool) && decision.action === "allow" && input.tool_use_id && runsVerifyScript(String(args.command ?? ""), env.root, cwd, resolveVerifyCommands(env.projectDir).commands)) {
		const sessionId = input.session_id ?? "";
		const call = { id: input.tool_use_id, at: Date.now() };
		bestEffort(() => saveState(env.stateDir, sessionId, { ...loadState(env.stateDir, sessionId), verifyCall: call }));
	}
	const result = respondTo(decision, warnings);
	return notice ? noted(result, notice) : result;
}

/**
 * A kit reviewer about to start: refused while the edits are unverified (its verdict would only count as Inconclusive),
 * and a question to the user before a third round without a Yes on the branch. The review gate's waiver turns it off.
 */
function reviewDispatch(input: HookInput, env: HookEnv): HookResult {
	const loaded = loadGuardConfig(env.projectDir);
	if (loaded.config.reviewGate === false) return { warning: loaded.warnings.join("\n") || undefined };
	const sessionId = input.session_id ?? "";
	const all = resolveVerifyCommands(env.projectDir, { detect: false }).commands;
	// Under checks: ci the review waits only for the fast checks; CI runs the rest on the PR.
	const commands = loaded.config.checks === "ci" ? resolveFastCommands(env.projectDir, all).fast : all;
	const state = verifiedState(env, sessionId, commands);
	const owed = commands.filter((c) => !state.green.includes(c));
	// The branch under review is the checkout the agent works in; from a folder of repositories itself, any of them.
	const where = input.cwd || env.projectDir;
	const { kind, repos } = projectRepos(env.projectDir);
	const inRepo = kind === "workspace" ? repos.map((r) => join(env.projectDir, r)).find((dir) => where === dir || where.startsWith(dir + "/")) : where;
	const dirs = inRepo !== undefined ? [inRepo] : repos.map((r) => join(env.projectDir, r));
	const rounds = Math.max(0, ...dirs.map((dir) => branchRounds(dir, env.projectDir, env.reviewsRoot)));
	const decision = checkReviewDispatch({ unverified: state.unverified, owed, verifyLine: `\`${verifyLine(env.root, commands, owed)}\` as a command of its own`, rounds });
	return respondTo(decision ?? { action: "allow" }, loaded.warnings);
}

/** The session's verify state with changes no hook saw taken in and content already verified credited; never unverified without commands. */
function verifiedState(env: HookEnv, sessionId: string, commands: string[]): SessionState {
	let state = loadState(env.stateDir, sessionId);
	if (commands.length === 0) return { ...state, unverified: false };
	try {
		const tracked = trackTree(env, sessionId);
		state = creditByContent(env, sessionId, tracked.state, tracked.fresh, Date.now() + KEY_BUDGET_MS);
	} catch {
		// the saved state stands
	}
	return state;
}

/**
 * `true` when the checks passed on exactly `sha`'s content: the content key of that commit (in a workspace, with the other
 * parts as they are now) is the one the last passing run of every check stored, wherever HEAD is (a local merge, a
 * worktree). Otherwise what must happen first, or `cannot` when no run here could prove it.
 */
function verifiedAt(env: HookEnv, sessionId: string, where: string, sha: string): ReturnType<VerifiedAt> {
	const { commands, error } = resolveVerifyCommands(env.projectDir);
	if (error || commands.length === 0) return { cannot: "no verification commands can be read here" };
	return contentAt(env, sessionId, where, sha, commands, (s) => s.verifiedKey, `the checks pass on it: run \`${verifyScriptCommand(env.root)}\` as a command of its own`);
}

/**
 * Whether the checks the gate modes ask for passed on commit `sha`: the fast tier (`fastKey`) under `checks: "ci"`, every
 * check (`verifiedKey`) otherwise. No commands at all: nothing to check (`true`); unreadable ones: `cannot`, which asks.
 */
function sentAt(env: HookEnv, sessionId: string, where: string, sha: string, ci: boolean): ReturnType<VerifiedAt> {
	const { commands, error } = resolveVerifyCommands(env.projectDir);
	if (error) return { cannot: `the verification commands can't be read (${error})` };
	if (commands.length === 0) return true;
	if (!ci) return contentAt(env, sessionId, where, sha, commands, (s) => s.verifiedKey, "the checks pass on it");
	return contentAt(env, sessionId, where, sha, resolveFastCommands(env.projectDir, commands).fast, (s) => s.fastKey, "the fast checks pass on it");
}

/** Whether `key(state)` is the content key of commit `sha` with `commands`. */
function contentAt(env: HookEnv, sessionId: string, where: string, sha: string, commands: string[], key: (s: SessionState) => string | undefined, run: string): ReturnType<VerifiedAt> {
	try {
		const tracked = trackTree(env, sessionId);
		const state = tracked.state;
		if (state.gitOff) return { cannot: "the working tree isn't fingerprinted in this session" };
		const stored = key(state);
		if (stored === undefined) return run;
		const top = gitTop(where);
		const repo = top === undefined ? undefined : relative(canonical(env.projectDir), canonical(top));
		const tree = repo === undefined || repo.startsWith("..") ? undefined : commitTree(tracked.fresh, repo, sha);
		if (tree === undefined) return { cannot: "the commit's repository isn't fingerprinted in this session" };
		const found = contentKey(env.projectDir, tree, commands, { deadline: Date.now() + KEY_BUDGET_MS, ignore: resolveIgnore(env.projectDir) });
		return found !== undefined && found === stored ? true : run;
	} catch {
		return run;
	}
}

/** The top folder of the git checkout holding `dir`. */
function gitTop(dir: string): string | undefined {
	const r = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, encoding: "utf8", timeout: 5000 });
	return r.status === 0 ? r.stdout.trim() : undefined;
}

/** How to run the owed checks: the verify script, with `--only` for a subset in a form the gate credits as written. */
function verifyLine(root: string, commands: string[], owed: string[]): string {
	// Single quotes hold anything but `'`, and the gate reads `\` as `/`.
	const subset = owed.length > 0 && owed.length < commands.length && owed.every((c) => !/['\\]/.test(c));
	return subset ? `${verifyScriptCommand(root)} ${owed.map((c) => `--only ${shellWord(c)}`).join(" ")}` : verifyScriptCommand(root);
}

/** PreToolUse's answer: no opinion on an allowed call (Claude Code's own permission rules still apply), else deny or ask. */
function respondTo(decision: GuardDecision, warnings: string[]): HookResult {
	const warning = warnings.length > 0 ? warnings.join("\n") : undefined;
	if (decision.action === "allow") return { warning };
	return {
		warning,
		output: {
			hookSpecificOutput: {
				hookEventName: "PreToolUse",
				permissionDecision: decision.action === "block" ? "deny" : "ask",
				permissionDecisionReason: `Guard: ${decision.reason}`,
			},
		},
	};
}

const GUARD_FILE = ".claude/guard.json";

const STATE_WRITE: GuardDecision = { action: "block", reason: "The kit's session state is written only by its hooks." };

function inState(env: HookEnv, path: string): boolean {
	return [[env.stateDir, path], [canonical(env.stateDir), canonical(path)]].some(([dir, p]) => {
		const rel = relative(dir!, p!);
		return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
	});
}

/** Takes the session's guard baseline (lib/scope.ts) at SessionStart, unless the session already has one. */
function takeBaseline(env: HookEnv, sessionId: string): void {
	const state = loadState(env.stateDir, sessionId);
	if (!state.guardBaseline) saveState(env.stateDir, sessionId, { ...state, guardBaseline: guardBaseline(env.projectDir, GUARD_FILE, (root) => loadGuardConfig(root).config) });
}

/** Takes each root's `core.hooksPath` folder at SessionStart, unless the session already has all of them. */
function takeHooksPaths(env: HookEnv, sessionId: string): void {
	const state = loadState(env.stateDir, sessionId);
	if (state.hooksPaths && !state.hooksPathsPartial) return;
	const status = { complete: true };
	const paths = hooksPaths(env.projectDir, undefined, status);
	// A later read only adds: a repository read before keeps its folder when its read times out this time.
	saveState(env.stateDir, sessionId, { ...loadState(env.stateDir, sessionId), hooksPaths: { ...state.hooksPaths, ...paths }, hooksPathsPartial: !status.complete });
}

/** The baseline SessionStart took. None (lost, unwritable, never taken): no repository loosens anything or pushes silently. */
function sessionBaseline(env: HookEnv, sessionId: string): GuardBaseline {
	return loadState(env.stateDir, sessionId).guardBaseline ?? {};
}

/**
 * The gate-mode config problems (the session folder's guard.json modes and verify.json `fast`), told to the user once
 * per session in a `systemMessage` on the first tool call that meets them, and again only when they change.
 */
function withConfigNote(result: HookResult, input: HookInput, env: HookEnv): HookResult {
	try {
		const sessionId = input.session_id ?? "";
		const raw = readProjectJson<GuardConfig>(env.projectDir, "guard");
		const problems = raw.error ? [] : resolveModes(raw as Record<string, unknown>).problems.map((p) => `${GUARD_FILE}: ${p}`);
		const { commands, error } = resolveVerifyCommands(env.projectDir);
		if (!error) problems.push(...resolveFastCommands(env.projectDir, commands).problems.map((p) => `.claude/verify.json: ${p}`));
		const text = problems.join("; ");
		const state = loadState(env.stateDir, sessionId);
		if ((state.configNoted ?? "") === text) return result;
		saveState(env.stateDir, sessionId, { ...state, configNoted: text });
		return text ? noted(result, `eng-kit gate modes: ${text}.`) : result;
	} catch {
		return result;
	}
}

/** `result` with `message` added to what the user sees (`systemMessage`). */
function noted(result: HookResult, message: string): HookResult {
	const output = result.output ?? {};
	const before = typeof output.systemMessage === "string" ? `${output.systemMessage}\n` : "";
	return { ...result, output: { ...output, systemMessage: `${before}${message}` } };
}

/** A root's guard config; `label` names its file in warnings. */
function loadGuardConfig(projectDir: string, label = GUARD_FILE): { config: GuardConfig; warnings: string[] } {
	const raw = readProjectJson<GuardConfig>(projectDir, "guard");
	const warnings = raw.error ? [`Guard config ignored: ${raw.error}`] : [];
	const modes = resolveModes(raw as Record<string, unknown>);
	const regexes = (value: unknown) =>
		strings(value).filter((source) => {
			try {
				new RegExp(source);
				return true;
			} catch {
				warnings.push(`Guard: invalid regex ignored in ${label}: ${source}`);
				return false;
			}
		});
	return {
		config: {
			label,
			block: regexes(raw.block),
			confirm: regexes(raw.confirm),
			allow: regexes(raw.allow),
			protectedPaths: strings(raw.protectedPaths),
			workDocs: Array.isArray(raw.workDocs) ? strings(raw.workDocs) : undefined,
			reviewGate: raw.reviewGate !== false,
			prFeedback: raw.prFeedback === undefined ? undefined : feedbackConfig(raw.prFeedback),
			checks: modes.checks,
			review: modes.review,
			reviewCheck: modes.reviewCheck,
		},
		warnings,
	};
}

function postToolUse(input: HookInput, env: HookEnv): HookResult {
	const tool = input.tool_name ?? "";
	const failed = input.hook_event_name === "PostToolUseFailure";
	const sessionId = input.session_id ?? "";
	const args = input.tool_input ?? {};

	if (EDIT_TOOLS.has(tool)) {
		if (failed) return {};
		const path = String(args.file_path ?? args.notebook_path ?? "");
		let label = UNKNOWN_FILE;
		let certain = false;
		if (path) {
			const abs = resolve(input.cwd || env.projectDir, path);
			const rel = relative(env.projectDir, abs);
			// Plans, memory and scratch files outside the project don't change what the checks verify.
			if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return {};
			if (ignoredPath(env.projectDir, rel, resolveIgnore(env.projectDir))) return {};
			label = rel.replaceAll("\\", "/");
			certain = isFileAt(env.projectDir, abs, label);
		}
		const state = loadState(env.stateDir, sessionId);
		// Only a path that is the file itself may narrow the commands owed (verify.json `paths`); any other owes them all.
		const next = certain ? markEdited(env.projectDir, state, [label]) : markEdited(env.projectDir, state, [], [label]);
		if (next !== state) saveState(env.stateDir, sessionId, next);
		// The edit is counted; the next comparison starts after it.
		let covered = false;
		bestEffort(() => {
			const { fresh } = trackTree(env, sessionId);
			covered = certain && fresh !== undefined && keyCovers(env.projectDir, fresh, label);
		});
		// An edit the content key can't read (a gitignored file, one through a symlink, skip-worktree) could be undone
		// unseen: content counts as verified again only after the next green run.
		if (!covered) dropKey(env, sessionId);
		return {};
	}
	if (!SHELL_TOOLS.has(tool)) return {};
	// A PR/MR the agent opened makes later pushes to its branch landings (review gate).
	if (input.tool_use_id) settlePr(env.projectDir, input.tool_use_id, !failed, env.reviewsRoot);

	const shell = String(args.command ?? "");
	if (!failed) {
		const touched = touchedPrs(shell, input.cwd || env.projectDir);
		notePrTouched(env, sessionId, touched);
		noteMrWatch(env, sessionId, shell, input.cwd || env.projectDir, touched);
	}
	const { commands } = resolveVerifyCommands(env.projectDir);
	// Files this command changed, whatever wrote them (a failed or background command may have written too). Only a
	// verification run that passed and did nothing else keeps its own changes (a formatter, `lint --fix`) off the count for the
	// checks it ran; they still owe the others (below).
	// Only the record of a run this call launched speaks for it: an older one (an earlier run, a call that wrote none) doesn't.
	const scriptRun = ownRun(loadState(env.stateDir, sessionId), input.tool_use_id, readRun(env.projectDir, env.runsRoot));
	const scriptPassed = !!scriptRun?.ok && Date.now() - scriptRun.finishedAt < RUN_MAX_AGE_MS;
	const exempt =
		!failed && verificationOnly(shell, commands, (words) => scriptPassed && isKitScript(words, env.root, input.cwd || env.projectDir, commands));
	const tracked = trackTree(env, sessionId, input.tool_use_id ?? "", { command: shell, cwd: input.cwd || env.projectDir, exempt, powershell: tool === "PowerShell" });
	const { marked, own } = tracked;
	// A check's own changes (a formatter) still owe the checks that ran before them: the tree after them is no verified content.
	const keyTree = own.exact.length + own.guessed.length > 0 ? undefined : tracked.fresh;
	// A verify call reported in the foreground has ended, unless its run wrote a start and goes on in the background.
	const isVerifyRun = runsVerifyScript(shell, env.root, input.cwd || env.projectDir, commands);
	const ended = args.run_in_background !== true && isVerifyRun;
	// Only a verify call that started counts as a launch; a failed report (a background task that didn't start) doesn't.
	const { state } = settleLaunch(env, sessionId, reported(env, sessionId, tracked.state, !failed && isVerifyRun ? input.tool_use_id : undefined), ended, keyTree);
	// A background run reports success when it starts, not when the checks finish.
	if (args.run_in_background === true) return {};
	// A run of this call that failed: its commands don't stand green any more, like a failed plain command, also when the
	// call changed files (a formatter in the run).
	if (isVerifyRun && scriptRun && !scriptRun.ok) {
		if (state.unverified && commands.length > 0) saveState(env.stateDir, sessionId, withoutGreen(state, commands, scriptRun.commands));
		return {};
	}
	// A call that changed files proves nothing about them, whatever checks it also ran.
	if (marked.length > 0) return {};
	creditCall(env, sessionId, state, { shell, commands, failed, isVerifyRun }, keyTree);
	// A check's own changes (a formatter, `lint --fix`) are off the count for the checks that ran, not for the others.
	if (own.exact.length + own.guessed.length > 0) {
		const ran = isVerifyRun ? (scriptRun?.commands ?? []) : commands.filter((c) => commandMatches(shell, c));
		const after = loadState(env.stateDir, sessionId);
		const next = markEdited(env.projectDir, after, own.exact, own.guessed, ran);
		if (next !== after) saveState(env.stateDir, sessionId, next);
	}
	return {};
}

/** `run` if the verify call `toolUseId` launched it: the call's PreToolUse noted the call, and the run started after that. */
function ownRun(state: SessionState, toolUseId: string | undefined, run: RunRecord | undefined): RunRecord | undefined {
	const call = state.verifyCall;
	if (!run || !toolUseId || call?.id !== toolUseId || run.startedAt === undefined || run.startedAt < call.at) return undefined;
	return run;
}

/** Credits the checks a shell call ran: the verify script by its run record, a configured command by its exit code. */
function creditCall(env: HookEnv, sessionId: string, state: SessionState, call: { shell: string; commands: string[]; failed: boolean; isVerifyRun: boolean }, keyTree: Tree | undefined): void {
	const { shell, commands, failed, isVerifyRun } = call;
	if (!state.unverified) {
		// Already verified (a new session starts so): a passing run of every check still proves this content, which a Yes
		// carried across a rebase needs (`verifiedAt`).
		// Only the record of the run this call launched (`ownRun`): an older or another session's record proves nothing now.
		const run = isVerifyRun && commands.length > 0 ? ownRun(state, state.verifyCall?.id, readRun(env.projectDir, env.runsRoot)) : undefined;
		const byScript = run?.ok === true && Date.now() - run.finishedAt < RUN_MAX_AGE_MS && commands.every((c) => run.commands.includes(c));
		// An exact, passing run of every configured command in this call counts the same.
		const byCommands = !isVerifyRun && !failed && commands.length > 0 && commands.every((c) => commandMatches(shell, c));
		const passed = byScript ? run!.commands : !isVerifyRun && !failed ? commands.filter((c) => commandMatches(shell, c)) : [];
		const next = fastKeyed(env, byScript || byCommands ? keyed(env, state, keyTree) : state, passed, keyTree);
		if (next !== state) saveState(env.stateDir, sessionId, next);
		return;
	}
	const credit = (passed: string[]) => saveState(env.stateDir, sessionId, fastKeyed(env, withKey(env, state, credited(state, commands, passed), keyTree), passed, keyTree));

	if (isVerifyRun) {
		if (commands.length === 0) return;
		const run = readRun(env.projectDir, env.runsRoot);
		if (run) {
			// The script records its own result, so a pipe that hides the exit code doesn't matter. A run that started before
			// the last counted change didn't check it, however late it finished.
			const fresh = (run.startedAt === undefined || run.startedAt >= state.editedAt) && run.finishedAt >= state.editedAt && Date.now() - run.finishedAt < RUN_MAX_AGE_MS;
			if (run.ok && fresh) credit(run.commands);
			return;
		}
		// No record (it could not be written): trust only an unpiped exit code, and only of a run of every command (with
		// `--only`, nothing says which ran). A run still going (Claude Code moved the call to the background) has no exit
		// code yet; its result is settled from the record (`settleLaunch`).
		const words = tokenize(shell);
		if (!failed && !words.includes("|") && !words.includes("--only") && !readRunStart(env.projectDir, env.runsRoot)) credit(commands);
		return;
	}
	const ran = commands.filter((c) => commandMatches(shell, c));
	if (ran.length === 0) return;
	if (!failed) credit(ran);
	else saveState(env.stateDir, sessionId, withoutGreen(state, commands, ran));
}

function isFolder(path: string): boolean {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
}

/** Whether `abs` names the file itself at `label`: it exists, and its real path (symlinks resolved, letter case as stored) is `label`. */
function isFileAt(projectDir: string, abs: string, label: string): boolean {
	try {
		return relative(realpathSync.native(projectDir), realpathSync.native(abs)).replaceAll("\\", "/") === label;
	} catch {
		return false;
	}
}

/**
 * `after`, with the content key of `fresh` (the fingerprint this hook call took) when it turns `before` verified: content
 * the checks just passed on. No key from an older fingerprint or once git is off; a key that can't be taken drops the old.
 */
function withKey(env: HookEnv, before: SessionState, after: SessionState, fresh: Tree | undefined, deadline?: number): SessionState {
	if (!before.unverified || after.unverified) return after;
	return keyed(env, after, fresh, deadline);
}

/** `state` with the fast tier's content key of `fresh` when `passed` covers every fast command (lib/modes.ts); else as it was. */
function fastKeyed(env: HookEnv, state: SessionState, passed: string[], fresh: Tree | undefined, deadline?: number): SessionState {
	// Only checks: ci reads the fast key: elsewhere it would be a second hash of the same tree on every green run.
	if (loadGuardConfig(env.projectDir).config.checks !== "ci") return state;
	const { fast } = resolveFastCommands(env.projectDir, resolveVerifyCommands(env.projectDir).commands);
	if (fast.length === 0 || !fast.every((c) => passed.includes(c)) || !fresh || state.gitOff) return state;
	const key = contentKey(env.projectDir, fresh, fast, { deadline, ignore: resolveIgnore(env.projectDir) });
	const { fastKey: _, ...rest } = state;
	return key === undefined ? rest : { ...rest, fastKey: key };
}

/** `state` with the content key of `fresh` as the verified content (none when it can't be taken). */
function keyed(env: HookEnv, state: SessionState, fresh: Tree | undefined, deadline?: number): SessionState {
	const key = fresh && !state.gitOff ? contentKey(env.projectDir, fresh, resolveVerifyCommands(env.projectDir).commands, { deadline, ignore: resolveIgnore(env.projectDir) }) : undefined;
	const { verifiedKey: _, ...rest } = state;
	return key === undefined ? rest : { ...rest, verifiedKey: key };
}

/** Forgets the stored content key, if any. */
function dropKey(env: HookEnv, sessionId: string): void {
	const state = loadState(env.stateDir, sessionId);
	if (state.verifiedKey === undefined && state.fastKey === undefined) return;
	const { verifiedKey: _, fastKey: __, ...rest } = state;
	saveState(env.stateDir, sessionId, rest);
}

/**
 * `state`, verified when its edits brought the tree back to content the checks already passed on (a restored file, a
 * pull of a squash-merged branch verified before): the content key of `fresh` equals the stored one. Saved when it is.
 */
function creditByContent(env: HookEnv, sessionId: string, state: SessionState, fresh: Tree | undefined, deadline: number): SessionState {
	if (!state.unverified || state.verifiedKey === undefined || !fresh || state.gitOff) return state;
	const { commands, error } = resolveVerifyCommands(env.projectDir);
	if (error || commands.length === 0 || contentKey(env.projectDir, fresh, commands, { deadline, ignore: resolveIgnore(env.projectDir) }) !== state.verifiedKey) return state;
	const next = credited(state, commands, commands);
	saveState(env.stateDir, sessionId, next);
	return next;
}

/** `state` (unverified) after `failed` failed: they leave the green commands. */
function withoutGreen(state: SessionState, commands: string[], failed: string[]): SessionState {
	return credited({ ...state, green: state.green.filter((c) => !failed.includes(c)) }, commands, []);
}

/** `state` (unverified) after `passed` passed: they join the green commands, and the edits are verified once all are. */
function credited(state: SessionState, commands: string[], passed: string[]): SessionState {
	const green = [...new Set([...state.green, ...passed.filter((c) => commands.includes(c))])];
	const unverified = commands.length === 0 || commands.some((c) => !green.includes(c));
	return { ...state, unverified, green, edited: unverified ? state.edited : [] };
}

const MAX_LISTED = 5;

const MAX_PENDING = 8;

/**
 * Compares the working tree with the session's fingerprint and counts what changed as edits, then stores the new one.
 * With `callId` alone (before a shell call) it also keeps the tree for that call; with `after` (its result) it compares
 * with the tree taken before the call, and outside git, without a fingerprint or once git has failed in the session,
 * reads the files the command writes from its text, as it does inside a workspace part the fingerprint is blind to
 * (`callChanges`). Taking the fingerprint before loading the state keeps a mark that
 * another hook process saved meanwhile.
 */
function trackTree(
	env: HookEnv,
	sessionId: string,
	callId?: string,
	after?: { command: string; cwd: string; exempt: boolean; powershell?: boolean },
): { state: SessionState; marked: string[]; own: { exact: string[]; guessed: string[] }; fresh: Tree | undefined } {
	const ignore = resolveIgnore(env.projectDir);
	const why: { slow?: boolean; slowParts?: string[] } = {};
	const known = loadState(env.stateDir, sessionId);
	const tree = known.gitOff ? undefined : treeFingerprint(env.projectDir, ignore, why, { skip: known.slowParts, previous: known.tree });
	let state = loadState(env.stateDir, sessionId);
	const own = after && callId !== undefined ? state.pending[callId] : undefined;
	const before = own ?? state.tree;
	const ignored = ignoreFilter(env.projectDir, ignore);
	const { exact, guessed, paths } = trackedChanges(callChangesSplit(before, tree, env.projectDir, after), ignored);
	// Only a call compared with its own snapshot can claim the changes as a verification run's own.
	const exempted = !!(after?.exempt && own);
	const marked = paths.length > 0 && !exempted ? paths : [];
	// Targets read from the command's text may be other files than they look: they owe every command.
	if (marked.length > 0) state = markEdited(env.projectDir, state, exact, guessed);
	// A file that left git's listing was committed (a clean tracked file the key reads, or a deletion git no longer knows)
	// or hidden (assume-unchanged, skip-worktree, an exclude, also deleted unseen): a hidden one may hold edits the key no
	// longer sees.
	if (state.verifiedKey !== undefined && before !== undefined) {
		const left = tree === undefined ? undefined : Object.keys(before.files).filter((p) => !Object.hasOwn(tree.files, p));
		if (left === undefined || (left.length > 0 && !keyCoversAll(env.projectDir, tree!, left, undefined, true))) {
			const { verifiedKey: _, fastKey: __, ...rest } = state;
			state = rest;
		}
	}
	const pending = { ...state.pending };
	if (callId !== undefined) delete pending[callId];
	if (callId !== undefined && !after && tree) pending[callId] = tree;
	const kept = Object.fromEntries(Object.entries(pending).slice(-MAX_PENDING));
	const slowParts = [...new Set([...state.slowParts, ...(why.slowParts ?? [])])];
	state = { ...state, tree: tree ?? state.tree, gitOff: state.gitOff || why.slow === true, slowParts, pending: kept };
	saveState(env.stateDir, sessionId, state);
	return { state, marked, own: exempted ? { exact, guessed } : { exact: [], guessed: [] }, fresh: tree };
}

/** Change tracking is a best effort where it runs ahead of something that matters (the guard, the bootstrap). */
function bestEffort(fn: () => unknown): void {
	try {
		fn();
	} catch {
		// the next comparison (the call's result, Stop) still runs
	}
}


/**
 * Counts edited `paths`: each owes the commands whose verify.json `paths` cover it (every command without an entry), and
 * those leave the green ones. Paths no command covers change nothing; without commands every edit counts, as before.
 */
function markEdited(projectDir: string, state: SessionState, certain: string[], guesses: string[] = [], passed: string[] = []): SessionState {
	// A folder label (a submodule git lists by its path) stands for any file in it.
	const exact = certain.filter((p) => !isFolder(join(projectDir, p)));
	const guessed = [...new Set([...guesses, ...certain.filter((p) => !exact.includes(p))])];
	const { commands } = resolveVerifyCommands(projectDir);
	const { scopes } = resolveVerifyPaths(projectDir, commands);
	// `passed` ran in the call that made these changes: they aren't owed again for them.
	const owing = commands.filter((c) => !passed.includes(c));
	// A label that is gone (a deleted file or submodule) may have been a folder: it also owes the commands with a glob that can match a path inside it.
	const owedBy = (paths: string[]) => {
		const gone = paths.flatMap((p) => (existsSync(join(projectDir, p)) ? [] : commandsUnder(p, owing, scopes)));
		const owed = new Set([...owedCommands(paths, owing, scopes), ...gone]);
		return owing.filter((c) => owed.has(c));
	};
	const counted = commands.length === 0 ? [...exact, ...guessed] : [...exact.filter((p) => owedBy([p]).length > 0), ...(owing.length > 0 ? guessed : [])];
	if (counted.length === 0) return state;
	const owed = guessed.length > 0 ? owing : owedBy(counted);
	// Before the first counted edit, or after a green run, every command stands green.
	const green = (state.unverified ? state.green : commands).filter((c) => !owed.includes(c));
	const listed = [...new Set(counted)];
	const edited = [...state.edited.filter((e) => !listed.includes(e)), ...listed].slice(-MAX_LISTED);
	return { ...state, unverified: true, green, edited, editedAt: Date.now() };
}
const RUN_MAX_AGE_MS = 15 * 60 * 1000;
/** How long a launch may go without the script's start record before it counts as never started. */
const LAUNCH_GRACE_MS = 60_000;
/** Beyond its commands' timeouts, how long a run may take to start, record and exit. */
const RUN_MARGIN_MS = 60_000;

/**
 * Settles this session's launch of the verify script by the script's record: a finished run that passed the configured
 * commands, started at or after the launch and after the last counted change, clears the gate; a failed one started at or
 * after the launch takes its commands out of the green set; any finished run drops the launch. A run whose start record can still be going (`runGoing`), or a launch younger than
 * `LAUNCH_GRACE_MS` with no record yet (unless the call already `ended`), is `running`. Anything else drops the launch, so a run that died can't
 * hold Stop silent.
 */
function settleLaunch(env: HookEnv, sessionId: string, state: SessionState, ended = false, fresh?: Tree, keyDeadline?: number): { state: SessionState; running: boolean } {
	const launch = state.verifyLaunch;
	if (launch === undefined) return { state, running: false };
	const settled = (next: SessionState) => {
		const { verifyLaunch: _, ...rest } = next;
		saveState(env.stateDir, sessionId, rest);
		return { state: rest, running: false };
	};
	const run = readRun(env.projectDir, env.runsRoot);
	if (run && run.finishedAt >= launch) {
		const { commands } = resolveVerifyCommands(env.projectDir);
		const passed = run.ok && run.startedAt !== undefined && run.startedAt >= launch && run.startedAt >= state.editedAt && commands.length > 0;
		if (passed && state.unverified) return settled(fastKeyed(env, withKey(env, state, credited(state, commands, run.commands), fresh, keyDeadline), run.commands, fresh, keyDeadline));
		if (passed && commands.every((c) => run.commands.includes(c))) return settled(fastKeyed(env, keyed(env, state, fresh, keyDeadline), run.commands, fresh, keyDeadline));
		if (passed) return settled(fastKeyed(env, state, run.commands, fresh, keyDeadline));
		// The launched run failed: its commands don't stand green any more.
		const failedOwn = !run.ok && run.startedAt !== undefined && run.startedAt >= launch && state.unverified;
		return settled(failedOwn ? withoutGreen(state, commands, run.commands) : state);
	}
	const start = readRunStart(env.projectDir, env.runsRoot);
	if (start && start.startedAt >= launch ? runGoing(start, env.projectDir) : !ended && Date.now() - launch < LAUNCH_GRACE_MS) return { state, running: true };
	return settled(state);
}

/** A verify call's own result makes the launch noted in its PreToolUse this session's launch. */
function reported(env: HookEnv, sessionId: string, state: SessionState, toolUseId: string | undefined): SessionState {
	if (!toolUseId || state.verifyCall?.id !== toolUseId) return state;
	const { verifyCall, ...rest } = state;
	const next = { ...rest, verifyLaunch: verifyCall.at };
	saveState(env.stateDir, sessionId, next);
	return next;
}

/**
 * Whether a start record can be a run of this project still going: a process of this user's (the hook's) with that
 * pid exists, and the record started in the past, within the longest run its commands' timeouts allow.
 */
function runGoing(start: RunStart, projectDir: string): boolean {
	const now = Date.now();
	const longest = start.commands.length * verifyTimeoutSec(projectDir) * 1000 + RUN_MARGIN_MS;
	if (!Number.isInteger(start.pid) || start.pid <= 0 || start.startedAt > now || now - start.startedAt > longest) return false;
	try {
		process.kill(start.pid, 0);
		return true;
	} catch {
		// EPERM too: the script runs as the hook's user, so a process this user can't signal is someone else's
		return false;
	}
}

/** `command` (no `'` or `\` in it) as one word in bash, zsh and PowerShell: double quotes unless something expands there. */
function shellWord(command: string): string {
	return /["$`]/.test(command) ? `'${command}'` : `"${command}"`;
}

const SEPARATORS = new Set(["&&", "||", ";", "|", "|&", "&", "\n"]);
/** What may read the script's output after a pipe: the script records its own result, so a pipe hides nothing. */
const PIPE_READERS = new Set(["tail", "head", "grep", "tee", "select-object", "select", "select-string", "sls", "tee-object"]);

/**
 * A run of the kit's own verify script, the one the session context names: the command's only working segment is
 * `node <kit root>/scripts/verify.ts`, optionally piped into a reader (`tail`, `head`, `grep`, `tee`, or PowerShell's
 * `Select-Object`, `Select-String`, `Tee-Object`). A mention of the path (`cat`, `grep`, an editor, a heredoc body),
 * another `scripts/verify.ts`, a run chained with `&&` or `;`, or one sent to the background with `&` is not.
 */
export function runsVerifyScript(shell: string, root: string, cwd: string, commands: string[] = []): boolean {
	const segments: Array<{ words: string[]; joinedBy: string }> = [];
	let words: string[] = [];
	let joinedBy = "";
	let previous = "";
	let background = false;
	// Line continuations go first; then a backslash is a path separator, as in PowerShell and cmd paths.
	const text = shell.replace(/\\\r?\n/g, " ").replaceAll("\\", "/");
	for (const token of [...tokenize(stripRedirects(heredocs(text).text)), "\n"]) {
		if (!SEPARATORS.has(token)) {
			words.push(token);
			continue;
		}
		if (words.length > 0) {
			segments.push({ words, joinedBy });
			words = [];
			joinedBy = token;
			if (token === "&") background = true;
		} else if (token === "&" && previous === "|") {
			// `|&` is a pipe of both streams; tokenize emits it as `|` then `&`.
		} else if (token !== "\n") {
			// A separator after another one keeps the first (`|⏎`), as the shell does; anything else is a chain. A
			// leading one (PowerShell's call operator, `& node …`) only marks the first segment, which nothing checks.
			joinedBy = token;
		}
		previous = token;
	}
	const [first, ...rest] = segments;
	return (
		!background &&
		!!first &&
		isKitScript(first.words, root, cwd, commands) &&
		rest.every((seg) => seg.joinedBy === "|" && PIPE_READERS.has((seg.words[0] ?? "").toLowerCase()))
	);
}

/**
 * `node <path>` where the path, resolved against `cwd` (a `\` read as `/`), is the kit's `scripts/verify.ts`, followed
 * only by `--only <command>` pairs (the subset the verify gate names).
 */
function isKitScript(words: string[], root: string, cwd: string, commands: string[]): boolean {
	const pairs = words.slice(2);
	// Each `--only` word must be a configured command as written: anything else runs nothing, or runs code of its own.
	if (pairs.length % 2 !== 0 || pairs.some((w, i) => (i % 2 === 0 ? w !== "--only" : !commands.includes(w)))) return false;
	// The session context names a path without `..`; folding one away could hide what the shell actually runs.
	if (words.length < 2 || words[0] !== "node" || /(^|\/)\.\.(\/|$)/.test(words[1]!)) return false;
	const absolute = (path: string) => {
		const p = path.replaceAll("\\", "/");
		return posix.normalize(/^([A-Za-z]:)?\//.test(p) ? p : resolve(cwd, p).replaceAll("\\", "/"));
	};
	return absolute(words[1]!) === absolute(join(root, "scripts", "verify.ts"));
}

/**
 * The kit reviewer (plugin `eng-kit:reviewer`, project install `reviewer`) ends with its verdict: record it.
 * A report without the verdict lines sends the reviewer back once to add them; a handed-back one fails at once.
 */
function subagentStop(input: HookInput, env: HookEnv): HookResult {
	const entry = Date.now();
	const result = reviewerStop(input, env, entry + LOOKUP_DEADLINE_MS);
	// After the review gate, with only the hook's time left, so a slow branch lookup can't cost a verdict.
	recordUsage(env, input, "subagent", entry + HOOK_BUDGET_MS);
	return result;
}

function reviewerStop(input: HookInput, env: HookEnv, deadline: number): HookResult {
	if (!REVIEWER.test(input.agent_type ?? "")) return {};
	const ids = { promptId: input.prompt_id || input.session_id || "none", run: input.agent_id || "none" };
	// A background reviewer delivers its report through a SubagentHandback call; what it writes after that (a short
	// summary, often without the verdict lines) never reaches its caller, so the hand-back is the report.
	const handedBack = handbackReport(input.agent_transcript_path);
	const report = handedBack ?? input.last_assistant_message ?? "";
	// A review counts only for code that passed the checks: one that ran on unverified edits is Inconclusive, unless they
	// brought the tree back to content the checks already passed on.
	const sessionId = input.session_id ?? "";
	// The content then is verified, but a commit can hold other content: only a review of a HEAD with nothing listed in its
	// repository reviewed that content.
	const parsed = parseReview(report);
	let session = loadState(env.stateDir, sessionId);
	let otherContent = false;
	if (session.unverified && session.verifiedKey !== undefined) {
		try {
			const tracked = trackTree(env, sessionId);
			const credited = creditByContent(env, sessionId, tracked.state, tracked.fresh, Math.min(Date.now() + KEY_BUDGET_MS, deadline - REVIEW_LOOKUP_RESERVE_MS));
			if (!credited.unverified && parsed && tracked.fresh && cleanAt(tracked.fresh, parsed.sha)) session = credited;
			else otherContent = !credited.unverified;
		} catch {
			// the state stays unverified: the review counts as Inconclusive, as before
		}
	}
	// Under checks: ci the review waits only for the fast checks (as the dispatch does): CI runs the rest on the PR.
	const configured = resolveVerifyCommands(env.projectDir, { detect: false }).commands;
	const owed = loadGuardConfig(env.projectDir).config.checks === "ci" ? resolveFastCommands(env.projectDir, configured).fast.filter((c) => !session.green.includes(c)) : configured;
	const unverified = session.unverified && owed.length > 0;
	// Every lookup of this hook run shares one deadline inside the hook's timeout, so a warning always gets out.
	if (unverified && parsed) {
		const held = recordVerdict(env.projectDir, parsed.sha, "Inconclusive", ids, env.reviewsRoot, { base: parsed.base, report, deadline });
		// Not recorded as written (its BASE or HEAD is no commit): the named commit, else each HEAD, so it is never lost.
		const still = typeof held === "string" ? holdBack(env.projectDir, parsed.sha, ids, env.reviewsRoot, deadline, held) : held.missed === undefined ? undefined : holdBack(env.projectDir, parsed.sha, heldIds(ids), env.reviewsRoot, deadline);
		const unverifiedWarning = otherContent
			? "eng-kit review gate: the edits are back to verified content, but the review named a commit with other content than the working tree, so it counts as Inconclusive. Review the HEAD that holds the verified content, with nothing changed in its repository."
			: "eng-kit review gate: the review ran while edits were unverified, so it counts as Inconclusive. Run the verification commands, then review again.";
		return { warning: [unverifiedWarning, missedWarning(typeof held === "string" ? undefined : held.missed, still)].filter(Boolean).join("\n") };
	}
	const result = recordReview(env.projectDir, report, ids, env.reviewsRoot, deadline);
	if (typeof result !== "string") {
		if (result.missed === undefined) return {};
		// The reviewer's lines were fine: hold the commit back where the verdict may not have reached, keep its report.
		return { warning: missedWarning(result.missed, holdBack(env.projectDir, result.sha, heldIds(ids), env.reviewsRoot, deadline)) };
	}
	const warning = `eng-kit review gate: no verdict recorded: ${result}.`;
	// Sent back once already: the run failed. It counts as Inconclusive for the commit it reviewed, so a
	// parallel reviewer's Yes on that commit can't stand alone; a review of a later commit is unaffected.
	// A handed-back report is already delivered: sending the reviewer back can't change it, so it fails at once.
	if (input.stop_hook_active || handedBack !== undefined) {
		// A SHA that isn't a commit here (a typo) falls back to HEAD, so the failure is never lost.
		const still = holdBack(env.projectDir, reviewedHead(report), ids, env.reviewsRoot, deadline, result);
		return { warning: [warning, missedWarning(undefined, still)].filter(Boolean).join("\n") };
	}
	return {
		warning,
		output: {
			decision: "block",
			reason: `Review gate: ${result}. End your report with exactly three lines: \`Reviewed BASE: <the commit your range starts at>\`, \`Reviewed HEAD: <the SHA you reviewed>\` and \`Ready to merge: <one of Yes, No, With fixes, Inconclusive>\`.`,
		},
	};
}

/** The run id of the Inconclusive that holds a commit back after a verdict missed a repository (see `holdBack`). */
function heldIds(ids: { promptId: string; run: string }): { promptId: string; run: string } {
	return { promptId: ids.promptId, run: `${ids.run}-held` };
}

/** How long the lookups of one SubagentStop run may take in all, from its start, inside its 10 s hook timeout. */
const LOOKUP_DEADLINE_MS = 7000;
/** What a reviewer's content key leaves of that deadline for recording the verdict. */
const REVIEW_LOOKUP_RESERVE_MS = 3000;
/** Until when, from its start, a SubagentStop run may update the token ledger. */
const HOOK_BUDGET_MS = 8000;

/**
 * A warning when a verdict short of Yes could not be recorded in every repository that has the commit (`missed`), and
 * when the Inconclusive meant to hold the commit back could not be recorded everywhere either (`still`).
 */
function missedWarning(missed: string | undefined, still: string | undefined): string | undefined {
	if (missed === undefined && still === undefined) return undefined;
	const verdict = missed === undefined ? "" : `the verdict could not be recorded in every repository that has the commit (${missed})`;
	if (still === undefined) return `eng-kit review gate: ${verdict}; an Inconclusive now holds the commit back there.`;
	const held = `the Inconclusive meant to hold the commit back could not be recorded everywhere either (${still}): a Yes recorded there earlier or in parallel still counts. Review again once it can be recorded.`;
	return `eng-kit review gate: ${verdict === "" ? held.charAt(0).toUpperCase() + held.slice(1) : `${verdict}, and ${held}`}`;
}

/**
 * The message of the last SubagentHandback call in the subagent's current run, if any. A continued subagent keeps one
 * transcript, and each run starts with an incoming message: a user entry with more than tool results, or a
 * `queued_command` attachment (a coordinator message or a background-task notification queued while the subagent
 * worked), so a hand-back before the last one belongs to an earlier run. The transcript format is internal, so only
 * the entry types, an attachment's type, user content shapes and assistant `tool_use` blocks named SubagentHandback
 * with a string `input.message` are read; text the subagent only read sits in user entries and never counts.
 */
function handbackReport(path: string | undefined): string | undefined {
	if (!path) return undefined;
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch {
		return undefined;
	}
	let report: string | undefined;
	for (const line of text.split("\n")) {
		if (!line.includes('"SubagentHandback"') && !line.includes('"type":"user"') && !line.includes('"queued_command"')) continue;
		let entry: { type?: unknown; message?: { content?: unknown }; attachment?: { type?: unknown } };
		try {
			entry = JSON.parse(line);
		} catch {
			continue;
		}
		const content = entry.message?.content;
		if (entry.type === "user") {
			if (!Array.isArray(content) || content.some((block: { type?: unknown }) => block?.type !== "tool_result")) report = undefined;
			continue;
		}
		if (entry.type === "attachment" && entry.attachment?.type === "queued_command") {
			report = undefined;
			continue;
		}
		if (entry.type !== "assistant" || !Array.isArray(content)) continue;
		for (const block of content as Array<{ type?: unknown; name?: unknown; input?: { message?: unknown } }>) {
			if (block?.type === "tool_use" && block.name === "SubagentHandback" && typeof block.input?.message === "string") report = block.input.message;
		}
	}
	return report;
}

function stop(input: HookInput, env: HookEnv): HookResult {
	const started = Date.now();
	const result = stopGates(input, env);
	// After the gates, so a slow transcript read can't cost a reminder, and only in the time they left.
	recordUsage(env, input, "session", started + STOP_LEDGER_END_MS);
	return result;
}

function stopGates(input: HookInput, env: HookEnv): HookResult {
	const started = Date.now();
	const sessionId = input.session_id ?? "";
	if (input.stop_hook_active) {
		// The agent already answered the verify gate's send-back: what it edited since is judged now, so it isn't sent
		// back later for it. Another gate's block (or another plugin's) judges nothing: a verify run may still be going.
		const held = loadState(env.stateDir, sessionId);
		if (held.reminded && held.unverified && held.judged !== held.editedAt) saveState(env.stateDir, sessionId, { ...held, judged: held.editedAt });
		return {};
	}
	// A change no command reported (a background process, a subagent's script) is found here, before a run is settled.
	const tracked = trackTree(env, sessionId);
	// A content key at Stop gets what trackTree left of its budget, whether a settled run stores it or edits are compared with it.
	const keyDeadline = Math.min(Date.now() + KEY_BUDGET_MS, started + STOP_KEY_END_MS);
	const settled = settleLaunch(env, sessionId, tracked.state, false, tracked.fresh, keyDeadline);
	const running = settled.running;
	// Edits that brought the tree back to verified content owe nothing.
	const state = creditByContent(env, sessionId, settled.state, tracked.fresh, keyDeadline);
	const reasons: string[] = [];
	let systemMessage: string | undefined;
	const next = { ...state };

	// A verification run still going will report back; asking for another would only run the checks twice, and the
	// edits stay unjudged for the next Stop. So does an agent at work in the background: it may still edit the same
	// files, and its completion brings the agent back to judge them. Edits a Stop already judged (the agent ran no check, or reported a failing
	// one) are told to the user once instead of sending every later answer back (transcripts 2026-10..11: 40% of
	// firings repeated the previous one's file list).
	const judged = state.judged === state.editedAt;
	const waiting = running || agentsAtWork(input.background_tasks);
	// checks: "ci" leaves the checks to CI: the push gate asks for the fast ones, and Stop asks for none.
	const ciChecks = loadGuardConfig(env.projectDir).config.checks === "ci";
	if (state.unverified && !ciChecks && !state.reminded && !waiting && judged) {
		const { commands, error } = resolveVerifyCommands(env.projectDir);
		if (commands.length > 0 && !error && state.noted !== state.editedAt) {
			next.noted = state.editedAt;
			const files = state.edited.length > 0 ? `: ${state.edited.join(", ")}` : "";
			systemMessage = `eng-kit verify gate: earlier edits are still unverified${files}. Ask for the checks to be run when you want them verified.`;
		} else if ((commands.length === 0 || error) && !state.notified) {
			next.notified = true;
			const kitInit = existsSync(join(env.root, "skills")) ? "/eng-kit:kit-init" : "/kit-init";
			systemMessage = error
				? `eng-kit verify gate: edits weren't checked because the verification commands can't be read: ${error}`
				: `eng-kit verify gate: no verification commands found, so edits in this session weren't checked. Run ${kitInit} or add .claude/verify.json ({"commands": ["npm test"]}).`;
		}
	} else if (state.unverified && !ciChecks && !state.reminded && !waiting) {
		next.judged = state.editedAt;
		const { commands, error } = resolveVerifyCommands(env.projectDir);
		if (error) {
			next.reminded = true;
			reasons.push(
				`Verify gate: files changed since the last passing verification, and the verification commands can't be read: ${error} Fix .claude/verify.json, run the checks and read the output. Your next message is the last one the user reads: make it the complete final report (what changed, what the user must do next, the checks you ran and their results), not only the verification.`,
			);
		} else if (commands.length > 0) {
			next.reminded = true;
			const changed = state.edited.length > 0 ? ` Changed since the last green run: ${state.edited.join(", ")}.` : "";
			// verify.json `paths` can leave some commands green: name only the owed ones, and the script's `--only` for them.
			const owed = commands.filter((c) => !state.green.includes(c));
			const subset = owed.length > 0 && owed.length < commands.length && owed.every((c) => !/['\\]/.test(c));
			const script = verifyLine(env.root, commands, owed);
			const how = `Run \`${script}\` as a command of its own, with nothing chained after it (its output is already short), or: ${(subset ? owed : commands).map((c) => `\`${c}\``).join(", ")}, and read the output.`;
			reasons.push(
				`Verify gate: files changed since the last passing verification.${changed} ${how} Report only checks that actually ran in this session; if a check fails, fix the cause or say it is failing. Your next message is the last one the user reads: make it the complete final report (what changed, what the user must do next, the checks you ran and their results), not only the verification.`,
			);
		} else if (!state.notified) {
			// Nothing to run, so sending the agent back would only repeat its report: tell the user once instead.
			next.notified = true;
			const kitInit = existsSync(join(env.root, "skills")) ? "/eng-kit:kit-init" : "/kit-init";
			systemMessage = `eng-kit verify gate: no verification commands found, so edits in this session weren't checked. Run ${kitInit} or add .claude/verify.json ({"commands": ["npm test"]}).`;
		}
	}
	if (state.unverified && !state.pathsNoted) {
		const { problems } = resolveVerifyPaths(env.projectDir, resolveVerifyCommands(env.projectDir).commands);
		if (problems.length > 0) {
			next.pathsNoted = true;
			const note = `eng-kit verify gate: ${problems.join("; ")} in .claude/verify.json; a command a broken entry names checks every file.`;
			systemMessage = systemMessage ? `${systemMessage}\n${note}` : note;
		}
	}
	const dirs = loadGuardConfig(env.projectDir).config.workDocs ?? WORK_DOC_DIRS;
	// A workspace repository's own task-file folders, else the session folder's.
	// A repository's own folders only from the config the session started with (lib/scope.ts).
	const scope = guardScope(env.projectDir, (root) => loadGuardConfig(root).config, GUARD_FILE, sessionBaseline(env, sessionId));
	const dirsFor = (root: string) => (root === env.projectDir ? dirs : (scope.repos.get(root)?.workDocs ?? dirs));
	const due = taskFileReminders(env.projectDir, dirsFor, Date.now() + TASK_FILE_BUDGET_MS, { approved: !state.approvalReminded, finished: !state.workDocsReminded }, state.slowParts);
	if (due.approved.length > 0) {
		next.approvalReminded = true;
		reasons.push(approvalReminder(due.approved, due.onBase, due.workspace));
	}
	if (due.finished.length > 0) {
		next.workDocsReminded = true;
		reasons.push(workDocsReminder(due.finished));
	}
	const warning = taskFileWarning(due.skipped);
	const warned = warning ? { warning } : {};
	// Last, so the network gets what the other gates left of the hook's time.
	const pr = prFeedbackGate(env, state, started);
	if (pr.reason) reasons.push(pr.reason);
	if (pr.note) systemMessage = systemMessage ? `${systemMessage}\n${pr.note}` : pr.note;
	Object.assign(next, pr.state);
	if (reasons.length === 0 && !systemMessage) return warned;
	saveState(env.stateDir, sessionId, next);
	if (reasons.length === 0) return { ...warned, output: { systemMessage } };
	return { ...warned, output: { decision: "block", reason: reasons.join("\n\n"), ...(systemMessage ? { systemMessage } : {}) } };
}

/**
 * Whether a background agent that may edit is still running: an entry `{type: "subagent", status: "running"}` of the
 * Stop input's `background_tasks` whose `agent_type` isn't the kit reviewer (read-only, so the gate doesn't wait for
 * it). One without `agent_type` may edit. Any other shape, or no list (an older Claude Code), holds nothing.
 */
function agentsAtWork(tasks: unknown): boolean {
	if (!Array.isArray(tasks)) return false;
	return tasks.some((task: unknown) => {
		if (!task || typeof task !== "object") return false;
		const { type, status, agent_type } = task as { type?: unknown; status?: unknown; agent_type?: unknown };
		if (type !== "subagent" || status !== "running") return false;
		return agent_type === undefined || (typeof agent_type === "string" && !REVIEWER.test(agent_type));
	});
}

/** The content key at Stop is done by this long after Stop started, so the task-file and PR gates keep their time. */
const STOP_KEY_END_MS = 3500;
/** The PR feedback gate's share of the 10 s Stop hook: at most this long, and done by `PR_FEEDBACK_END_MS` after Stop started. */
const PR_FEEDBACK_BUDGET_MS = 6000;
const PR_FEEDBACK_END_MS = 8000;
/** The token ledger after the Stop gates gets the time left until this long after Stop started, inside the hook timeout. */
const STOP_LEDGER_END_MS = 9000;

/**
 * The PR feedback gate: for each PR branch this prompt touched, the open review items (lib/pr-feedback.ts). A set of
 * open items the agent wasn't sent back for yet is a reason; the same set again is a note for the user, once. Facts it
 * can't collect are a note; a repository not on GitHub, or a branch without an open PR, is silent.
 */
function prFeedbackGate(env: HookEnv, state: SessionState, started: number): { reason?: string; note?: string; state: Partial<SessionState> } {
	const touched = state.prTouched ?? [];
	const guard = loadGuardConfig(env.projectDir).config;
	const config = guard.prFeedback;
	// checks: ci or review: server: the agent waits for CI and the review before it calls the work done.
	const mustWatch = guard.checks === "ci" || guard.review === "server";
	const feedback = config?.enabled !== false;
	if (touched.length === 0 || (!feedback && !mustWatch)) return { state: {} };
	const deadline = Math.min(Date.now() + PR_FEEDBACK_BUDGET_MS, started + PR_FEEDBACK_END_MS);
	const script = join(env.root, "scripts", "pr-state.ts");
	const found = checkFeedback(touched, { deadline, gh: env.gh, config, recheck: (t) => `node "${script}" --repo "${t.dir}" --branch "${t.branch}"` });
	const next: Partial<SessionState> = {};
	const notes = feedback ? [...found.errors, ...found.partial] : [];
	const reasons: string[] = [];
	if (feedback && found.hash !== undefined && found.hash !== state.prFeedbackSent) {
		next.prFeedbackSent = found.hash;
		reasons.push(found.reason!);
	} else if (feedback && found.hash !== undefined) notes.push(...found.notReady);
	if (mustWatch) {
		const alive = (pid: number) => {
			try {
				process.kill(pid, 0);
				return true;
			} catch {
				return false;
			}
		};
		// Without the feedback gate's notes, facts the watch requirement couldn't collect are still the user's to know.
		if (!feedback) notes.push(...found.errors.map((e) => `PR watch not checked: ${e}`));
		const unwatched = (found.prs ?? []).filter((p) => p.head !== null && !watchSettled(readWatchRecord(p.dir, p.pr, env.watchRoot), p.head, alive));
		// A GitLab repository with merge request pipelines: the prompt's pushes there need `glab ci status --live` after them.
		const mrs = gitlabUnwatched(touched, state.mrWatched ?? []);
		const key = [...unwatched.map((p) => `${p.pr}@${p.head}`), ...mrs.map((m) => `mr:${m.dir}@${m.branch ?? ""}`)].sort().join(",");
		// Once per set of unwatched heads in a prompt: the next Stop for the same set tells the user instead.
		if ((unwatched.length > 0 || mrs.length > 0) && key !== state.prWatchAsked) {
			next.prWatchAsked = key;
			const watcher = join(env.root, "scripts", "pr-watch.ts");
			const modes = `--checks ${guard.checks} --review ${guard.review}${guard.reviewCheck ? ` --review-check ${shellWord(guard.reviewCheck)}` : ""}`;
			const until = `CI${guard.review === "server" ? " and the server review" : ""} report on the head`;
			if (unwatched.length > 0) {
				const commands = unwatched.map((p) => `PR #${p.pr} (head ${p.head!.slice(0, 7)}): \`node "${watcher}" --repo "${p.dir}" --pr ${p.pr} ${modes}\``).join("; ");
				reasons.push(`PR watch: these PRs must be followed until ${until}. Run each command in the background (run_in_background) and end your turn; its event brings you back. ${commands}. Handle it as git-workflow ("After a push") says.`);
			}
			if (mrs.length > 0) {
				const where = mrs.map((m) => `${m.branch ?? "the branch"} in ${m.dir}`).join(", ");
				reasons.push(`MR watch: the pipeline of ${where} must be followed until it reports. Run \`glab ci status --live\` in that repository in the background (run_in_background) and end your turn; its exit brings you back.`);
			}
		} else if (unwatched.length > 0 || mrs.length > 0) notes.push(`PR watch: ${[...unwatched.map((p) => `PR #${p.pr}`), ...mrs.map((m) => `${m.branch ?? "a branch"} in ${m.dir}`)].join(", ")} has no watcher on its head.`);
	}
	const reason = reasons.length > 0 ? reasons.join("\n\n") : undefined;
	const text = notes.map((n) => (/^(PR|MR) watch/.test(n) ? `eng-kit ${n}` : `eng-kit PR feedback gate: ${n}`)).join("\n");
	if (!text || text === state.prFeedbackNoted) return { reason, state: next };
	next.prFeedbackNoted = text;
	return { reason, note: text, state: next };
}

/**
 * Adds a transcript's tokens to the ledger (lib/usage.ts), on the branch of the folder the work runs in: a subagent
 * run as a whole, the session as what it added since its last snapshot. A convenience: it never fails the hook.
 */
function recordUsage(env: HookEnv, input: HookInput, kind: "subagent" | "session", until?: number): void {
	try {
		const id = kind === "session" ? input.session_id : input.agent_id;
		const path = kind === "session" ? input.transcript_path : input.agent_transcript_path;
		// Each git call gets the time left before `until`; with none left the ledger misses this run.
		const branchOf = (dir: string) => {
			const left = until === undefined ? undefined : Math.floor(until - Date.now());
			return left !== undefined && left < 1 ? undefined : currentBranch(dir, left);
		};
		// One folder for the branch and the ledger: the one the work runs in when it is a repository (a worktree, or
		// another repository than the project's), where the status line and usage-log read it.
		const dir = input.cwd && branchOf(input.cwd) ? input.cwd : env.projectDir;
		const branch = branchOf(dir);
		if (!branch || !id || (until !== undefined && Date.now() >= until)) return;
		const used = path ? readTranscriptUsage(path) : [];
		if (used.length === 0) return;
		const tokens: Tokens = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
		for (const { tokens: t } of used) for (const key of Object.keys(tokens) as Array<keyof Tokens>) tokens[key] += t[key];
		if (kind === "session") return appendSessionSnapshot(dir, id, tokens, branch, env.usageRoot);
		// The model that used the most tokens names the run; a plugin's agent counts under its own name.
		const model = used.reduce((a, b) => (total(b.tokens) > total(a.tokens) ? b : a)).model;
		const agent = (input.agent_type || "subagent").replace(/^[^:]+:/, "");
		appendUsage(dir, { kind, id, agent, model, tokens, branch, at: Date.now() }, env.usageRoot);
	} catch {
		// The ledger is optional; the hook's own work goes on.
	}
}

function userPromptSubmit(input: HookInput, env: HookEnv): HookResult {
	const sessionId = input.session_id ?? "";
	const state = loadState(env.stateDir, sessionId);
	if (state.reminded || state.approvalReminded || state.workDocsReminded || state.prTouched || state.prWatchAsked || state.mrWatched) {
		// The watch requirement is per prompt: a new prompt that pushes again is asked again.
		const { prTouched: _, prWatchAsked: __, mrWatched: ___, ...rest } = state;
		saveState(env.stateDir, sessionId, { ...rest, reminded: false, approvalReminded: false, workDocsReminded: false });
	}
	// Only the user types a prompt: the command as Claude Code runs it (first thing in the prompt, no arguments) waives.
	if (!WAIVE_COMMAND.test(input.prompt ?? "")) return {};
	const result = waiveReview(env.projectDir, { promptId: input.prompt_id || sessionId || "none", run: "user-waiver" }, env.reviewsRoot, input.cwd || env.projectDir);
	const done = result.waived.map((w) => `${w.sha.slice(0, 7)}${w.branch ? ` (${w.branch})` : ""}${relative(env.projectDir, w.dir) === "" ? "" : ` in ${relative(env.projectDir, w.dir)}`}`);
	const additionalContext = [
		done.length > 0 ? `eng-kit review gate: Waived by the user for ${done.join(", ")}. Landing that exact commit asks the user to confirm; any later change needs a review or another waiver.` : undefined,
		result.problems.length > 0 ? `eng-kit review gate: ${result.problems.join("; ")}.` : undefined,
	].filter(Boolean).join("\n");
	return { output: { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext } } };
}

/** `glab ci status … --live`, the pipeline watch git-workflow names for GitLab (in the background, it counts at launch). */
const GLAB_WATCH = /\bglab\s+ci\s+status\b[^\n;&|]*\s--live\b/;

/**
 * Keeps which repositories' pipelines this prompt watched after its last push there: a push forgets its repository,
 * and a `glab ci status --live` call (run from the repository, or after `cd <dir> &&`) records it.
 */
function noteMrWatch(env: HookEnv, sessionId: string, shell: string, cwd: string, touched: Array<{ dir: string }>): void {
	const pushed = new Set(touched.map((t) => topOf(t.dir)).filter((d): d is string => d !== undefined));
	const lead = /^\s*cd\s+("[^"]+"|'[^']+'|\S+)\s*&&/.exec(shell);
	const watched = GLAB_WATCH.test(shell) ? topOf(lead ? resolve(cwd, lead[1]!.replace(/^["']|["']$/g, "")) : cwd) : undefined;
	if (pushed.size === 0 && watched === undefined) return;
	const state = loadState(env.stateDir, sessionId);
	const kept = (state.mrWatched ?? []).filter((d) => !pushed.has(d));
	saveState(env.stateDir, sessionId, { ...state, mrWatched: watched === undefined || kept.includes(watched) ? kept : [...kept, watched] });
}

/** A folder's git top folder, or undefined outside git. */
function topOf(dir: string): string | undefined {
	const r = spawnSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8", timeout: 5000 });
	return r.status === 0 ? r.stdout.trim() : undefined;
}

/**
 * The branches the prompt pushed in a GitLab repository whose CI runs on merge requests (not on GitHub, and
 * `.gitlab-ci.yml` naming merge requests: lib/ci.ts `prTriggered`), with no pipeline watch after the push.
 */
function gitlabUnwatched(touched: Array<{ dir: string; branch?: string }>, watched: string[]): Array<{ dir: string; branch?: string }> {
	return touched.flatMap((t) => {
		const top = topOf(t.dir);
		if (top === undefined || watched.includes(top)) return [];
		const remote = spawnSync("git", ["-C", top, "remote", "get-url", "origin"], { encoding: "utf8", timeout: 5000 });
		if (remote.status === 0 && /github\.com/i.test(remote.stdout)) return [];
		return prTriggered(top).includes(".gitlab-ci.yml") ? [{ dir: top, branch: t.branch }] : [];
	});
}

/** Adds the PR branches a call touched to this prompt's list, for the PR feedback gate at Stop. */
function notePrTouched(env: HookEnv, sessionId: string, touched: Array<{ dir: string; branch?: string }>): void {
	if (touched.length === 0) return;
	const state = loadState(env.stateDir, sessionId);
	const known = state.prTouched ?? [];
	const key = (t: { dir: string; branch?: string }) => `${t.dir}\0${t.branch ?? ""}`;
	// The gate checks at most MAX_CHECKED branches; later ones in the prompt aren't kept.
	const added = touched.filter((t) => !known.some((k) => key(k) === key(t))).slice(0, Math.max(0, MAX_CHECKED - known.length));
	if (added.length > 0) saveState(env.stateDir, sessionId, { ...state, prTouched: [...known, ...added] });
}
function strings(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}
