import { describe, expect, it } from "vitest";
import { pathLastSegment } from "./path-display";

describe("pathLastSegment", () => {
	it("兼容两种分隔符，忽略尾部斜杠", () => {
		expect(pathLastSegment("C:\\Users\\a\\Percho\\")).toBe("Percho");
		expect(pathLastSegment("/home/a/percho")).toBe("percho");
		expect(pathLastSegment("/")).toBeUndefined();
	});
});
