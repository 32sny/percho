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
	let [program, ...rest] = words;
	if (program === "npx" || program === "bunx") {
		if (rest[0] === "--yes" || rest[0] === "-y") rest.shift();
		[program, ...rest] = rest;
		// Only recognize known package binaries. A package named git or curl isn't the system program.
		if (
			!program ||
			!["vitest", "jest", "mocha", "playwright", "vite", "biome", "eslint", "prettier", "tsc"].includes(
				program,
			)
		)
			return null;
	}
	if (!program) return null;
	if (program === "git") {
		const [subcommand, ...params] = rest;
		for (let i = 0; i < params.length; i++) {
			const arg = params[i];
			if (arg === "--") break;
			if (subcommand === "commit" && (arg === "-m" || arg === "--message")) {
				i++;
				continue;
			}
			if (
				arg === "--help" ||
				arg === "--version" ||
				arg === "--dry-run" ||
				(subcommand === "push" && arg === "-n")
			)
				return null;
			if (subcommand === "show" && arg?.includes(":") && !arg.startsWith("-")) return "readFile";
		}
	} else {
		for (const word of rest) {
			if (word === "--") break;
			if (word === "--help" || word === "--version") return null;
		}
	}
	if (program === "rg") {
		for (let i = 0; i < rest.length; i++) {
			const arg = rest[i];
			if (arg === "--files") return "findFiles";
			if (arg === "-g" || arg === "--glob" || arg === "-t" || arg === "--type") {
				i++;
				continue;
			}
			if (
				!arg ||
				![
					"--hidden",
					"--no-ignore",
					"--no-ignore-vcs",
					"--no-ignore-parent",
					"--no-ignore-global",
					"--follow",
					"-L",
					"-u",
					"-uu",
					"-uuu",
				].includes(arg)
			)
				break;
		}
	}
	if (program === "find" && rest.some((word) => /^-(delete|exec|execdir|ok|okdir|fprint|fprintf)/.test(word)))
		return null;
	if (program === "fd" && rest.some((word) => /^(-[xX]|--exec)/.test(word))) return null;
	if (
		program === "sed" &&
		rest[0] === "-n" &&
		/^\d+(?:,\d+)?p$/.test(rest[1] ?? "") &&
		rest.slice(2).every((word) => !word.startsWith("-"))
	)
		return "readFile";

	for (const length of [3, 2, 1]) {
		if (rest.length + 1 < length) continue;
		const prefix = [program, ...rest.slice(0, length - 1)];
		if (prefix.some((word) => /\s/.test(word))) continue;
		const action = actions.get(prefix.join(" "));
		if (action) return action;
	}
	if (["npm", "pnpm", "yarn", "bun"].includes(program)) {
		let action = rest[0] ?? "";
		const script = action === "run" || action === "run-script";
		if (script) action = rest[1] ?? "";
		if (action === "test" || action === "t") return "test";
		if (["lint", "typecheck", "type-check", "format", "check"].includes(action)) return "quality";
		if (action === "build") return "build";
		if (!script && ["install", "ci", "add"].includes(action)) return "install";
		if (action === "dev" || action === "start") return "dev";
		return null;
	}
	if (
		["vitest", "jest", "mocha", "pytest"].includes(program) ||
		(program === "playwright" && rest[0] === "test")
	)
		return "test";
	if (program === "vite")
		return rest[0] === "build"
			? "build"
			: !rest[0] || rest[0] === "dev" || rest[0] === "serve"
				? "dev"
				: null;
	if (program === "biome" || program === "ruff")
		return ["check", "lint", "format"].includes(rest[0] ?? "") ? "quality" : null;
	if (program === "tsc" && (rest.includes("--build") || rest.includes("-b"))) return "build";
	if (["eslint", "prettier", "tsc"].includes(program)) return "quality";
	return null;
}
