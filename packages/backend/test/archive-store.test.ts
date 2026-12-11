import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SessionArchiveStore } from "../src/session/archive-store";

const dirs: string[] = [];
function makeDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "percho-archive-"));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("SessionArchiveStore", () => {
	it("归档 / 取消归档往返，且落盘可被新实例读到", async () => {
		const dir = makeDir();
		const store = new SessionArchiveStore(dir);
		expect(await store.ids()).toEqual(new Set());

		await store.archive("s1");
		await store.archive("s2");
		expect(await store.ids()).toEqual(new Set(["s1", "s2"]));

		// 新实例（模拟重启）读到同样的集合
		expect(await new SessionArchiveStore(dir).ids()).toEqual(new Set(["s1", "s2"]));

		await store.unarchive("s1");
		expect(await store.ids()).toEqual(new Set(["s2"]));
	});

	it("重复归档幂等，取消不存在的 id 不报错", async () => {
		const dir = makeDir();
		const store = new SessionArchiveStore(dir);

		await store.archive("s1");
		await store.archive("s1");
		expect(await store.ids()).toEqual(new Set(["s1"]));

		await store.unarchive("never-archived");
		expect(await store.ids()).toEqual(new Set(["s1"]));
	});
});
