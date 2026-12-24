/**
 * 把 Bash 工具参数里的命令细分成可读的动作（"正在搜索代码" 而不是笼统的 "执行命令"）。
 * 规则移植自上游 76769c0 的 activity-status.ts，仅保留 Bash 命令分类部分。
 */

export type BashActivityKind =
	| "findFiles"
	| "searchCode"
	| "browseDirectory"
	| "readFile"
	| "countFile"
	| "diskUsage"
	| "processes"
	| "openFiles"
	| "request"
	| "locateProgram"
	| "mkdir"
	| "copy"
	| "move"
	| "permissions"
	| "gitHistory"
	| "gitShow"
	| "gitBranch"
	| "gitFetch"
	| "gitPush"
	| "gitRebase"
	| "prView"
	| "prChecks"
	| "ciWatch"
	| "containers"
	| "test"
	| "quality"
	| "build"
	| "install"
	| "changes"
	| "commit"
	| "dev";

const actions = new Map<string, BashActivityKind>([
	["rg", "searchCode"],
	["grep", "searchCode"],
	["ag", "searchCode"],
	["fd", "findFiles"],
	["find", "findFiles"],
	["ls", "browseDirectory"],
	["tree", "browseDirectory"],
	["cat", "readFile"],
	["head", "readFile"],
	["tail", "readFile"],
	["wc", "countFile"],
	["du", "diskUsage"],
	["df", "diskUsage"],
	["ps", "processes"],
	["pgrep", "processes"],
	["lsof", "openFiles"],
	["curl", "request"],
	["wget", "request"],
	["which", "locateProgram"],
	["whereis", "locateProgram"],
	["mkdir", "mkdir"],
	["cp", "copy"],
	["mv", "move"],
	["chmod", "permissions"],
	["git status", "changes"],
	["git diff", "changes"],
	["git commit", "commit"],
	["git log", "gitHistory"],
	["git show", "gitShow"],
	["git branch", "gitBranch"],
	["git fetch", "gitFetch"],
	["git push", "gitPush"],
	["git rebase", "gitRebase"],
	["gh pr view", "prView"],
	["gh pr checks", "prChecks"],
	["gh run watch", "ciWatch"],
	["docker ps", "containers"],
	["cargo test", "test"],
	["cargo check", "quality"],
]);

/** npx/bunx 只认已知包二进制：名为 git/curl 的 npm 包不是系统程序。 */
const RUNNER_BINARIES = new Set([
	"vitest",
	"jest",
	"mocha",
	"playwright",
	"vite",
	"biome",
	"eslint",
	"prettier",
	"tsc",
]);
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const RG_OPTIONS_WITH_ARGUMENT = new Set(["-g", "--glob", "-t", "--type"]);
const GIT_UNCLASSIFIED_FLAGS = new Set(["--help", "--version", "--dry-run"]);
const SEARCH_TOOLS_WITH_DANGEROUS_FLAGS: [string, RegExp][] = [
	["find", /^-(delete|exec|execdir|ok|okdir|fprint|fprintf)/],
	["fd", /^(-[xX]|--exec)/],
];

// Only remove literal wrappers. Keep quoted operators as data until the structure is known.
function commandWords(command: string): string[] {
	if (/[\r\n]/.test(command)) return [];
	const literal =
		/(?:2>\/dev\/null|&&|\||[\w./@:=+,-]+|(?:[a-zA-Z_]\w*=)?(?:"[^"$\x60\\]*"|'[^']*'))(?=[ \t]|$)/y;
	const input = command.trim();
	const words: string[] = [];
	for (let i = 0; i < input.length; ) {
		literal.lastIndex = i;
		const token = literal.exec(input);
		if (!token) return [];
		words.push(token[0]);
		i = literal.lastIndex;
		while (input[i] === " " || input[i] === "\t") i++;
	}
	if (words[0] === "cd" && words[2] === "&&") words.splice(0, 3);
	const start = words.findIndex((word) => !/^[_a-zA-Z]\w*=/.test(word));
	if (start < 0) return [];
	const pipe = words.indexOf("|");
	if (pipe >= 0) {
		if (!/^(head|tail)( -\d+| -n \d+)?$/.test(words.slice(pipe + 1).join(" "))) return [];
		words.length = pipe;
	}
	if (words.at(-1) === "2>/dev/null") words.pop();
	if (words.some((word) => word === "&&" || word === "2>/dev/null")) return [];
	return words.slice(start).map((word) => (/^["']/.test(word) ? word.slice(1, -1) : word));
}

function unwrapRunner(program: string, rest: string[]): { program: string; rest: string[] } | null {
	if (program !== "npx" && program !== "bunx") return { program, rest };
	const args = rest[0] === "--yes" || rest[0] === "-y" ? rest.slice(1) : rest;
	const [next, ...nextRest] = args;
	if (!next || !RUNNER_BINARIES.has(next)) return null;
	return { program: next, rest: nextRest };
}

/** git 子命令里带破坏性/只读查询以外的开关时不做动作归类。 */
/** git 子命令需要跳过动作归类时返回的哨兵值。 */
const SKIP_CLASSIFICATION = Symbol("skip-classification");

/** git 子命令里带破坏性/只读查询以外的开关时不做动作归类。 */
function gitActivity(rest: string[]): BashActivityKind | null | typeof SKIP_CLASSIFICATION {
	const [subcommand, ...params] = rest;
	for (let i = 0; i < params.length; i++) {
		const arg = params[i];
		if (arg === undefined || arg === "--") break;
		if (subcommand === "commit" && (arg === "-m" || arg === "--message")) {
			i++;
			continue;
		}
		if (GIT_UNCLASSIFIED_FLAGS.has(arg) || (subcommand === "push" && arg === "-n"))
			return SKIP_CLASSIFICATION;
		if (subcommand === "show" && arg.includes(":") && !arg.startsWith("-")) return "readFile";
	}
	return null;
}

function hasHelpOrVersionFlag(rest: string[]): boolean {
	for (const word of rest) {
		if (word === "--") break;
		if (word === "--help" || word === "--version") return true;
	}
	return false;
}

function rgActivity(rest: string[]): BashActivityKind | null {
	for (let i = 0; i < rest.length; i++) {
		const arg = rest[i];
		if (arg === undefined) break;
		if (arg === "--files") return "findFiles";
		if (RG_OPTIONS_WITH_ARGUMENT.has(arg)) {
			i++;
			continue;
		}
		break;
	}
	return null;
}

function packageManagerActivity(rest: string[]): BashActivityKind | null {
	let action = rest[0] ?? "";
	const isScript = action === "run" || action === "run-script";
	if (isScript) action = rest[1] ?? "";
	if (action === "test" || action === "t") return "test";
	if (["lint", "typecheck", "type-check", "format", "check"].includes(action)) return "quality";
	if (action === "build") return "build";
	if (!isScript && ["install", "ci", "add"].includes(action)) return "install";
	if (action === "dev" || action === "start") return "dev";
	return null;
}

const TEST_BINARIES = new Set(["vitest", "jest", "mocha", "pytest"]);
const QUALITY_BINARIES = new Set(["eslint", "prettier", "tsc"]);
const QUALITY_SUBCOMMANDS = new Set(["check", "lint", "format"]);

function toolBinaryActivity(program: string, rest: string[]): BashActivityKind | null {
	const subcommand = rest[0] ?? "";
	if (TEST_BINARIES.has(program) || (program === "playwright" && subcommand === "test")) return "test";
	if (program === "vite") {
		if (subcommand === "build") return "build";
		return !subcommand || subcommand === "dev" || subcommand === "serve" ? "dev" : null;
	}
	if (program === "biome" || program === "ruff")
		return QUALITY_SUBCOMMANDS.has(subcommand) ? "quality" : null;
	if (program === "tsc" && (rest.includes("--build") || rest.includes("-b"))) return "build";
	return QUALITY_BINARIES.has(program) ? "quality" : null;
}

function lookupAction(program: string, rest: string[]): BashActivityKind | null {
	for (const length of [3, 2, 1]) {
		if (rest.length + 1 < length) continue;
		const prefix = [program, ...rest.slice(0, length - 1)];
		if (prefix.some((word) => /\s/.test(word))) continue;
		const action = actions.get(prefix.join(" "));
		if (action) return action;
	}
	return null;
}

function isDangerousSearchCommand(program: string, rest: string[]): boolean {
	return SEARCH_TOOLS_WITH_DANGEROUS_FLAGS.some(
		([tool, pattern]) => program === tool && rest.some((word) => pattern.test(word)),
	);
}

function isSedPrint(program: string, rest: string[]): boolean {
	return (
		program === "sed" &&
		rest[0] === "-n" &&
		/^\d+(?:,\d+)?p$/.test(rest[1] ?? "") &&
		rest.slice(2).every((word) => !word.startsWith("-"))
	);
}

function classifyWords(words: string[]): BashActivityKind | null {
	const [rawProgram, ...rawRest] = words;
	if (!rawProgram) return null;
	const unwrapped = unwrapRunner(rawProgram, rawRest);
	if (!unwrapped) return null;
	const { program, rest } = unwrapped;
	if (program === "git") {
		const special = gitActivity(rest);
		if (special === SKIP_CLASSIFICATION) return null;
		if (special) return special;
	}
	if (hasHelpOrVersionFlag(rest)) return null;
	if (program === "rg") {
		const special = rgActivity(rest);
		if (special) return special;
	}
	if (isDangerousSearchCommand(program, rest)) return null;
	if (isSedPrint(program, rest)) return "readFile";
	const matched = lookupAction(program, rest);
	if (matched) return matched;
	if (PACKAGE_MANAGERS.has(program)) return packageManagerActivity(rest);
	return toolBinaryActivity(program, rest);
}

/** 解析 bash 工具参数并给出动作分类；无法归类时返回 null（显示通用工具名）。 */
export function classifyBashActivity(args?: string): BashActivityKind | null {
	if (!args?.trimEnd().endsWith("}")) return null;
	let command: unknown;
	try {
		command = JSON.parse(args)?.command;
	} catch {
		return null;
	}
	if (typeof command !== "string") return null;
	const words = commandWords(command);
	return words.length > 0 ? classifyWords(words) : null;
}
