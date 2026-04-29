import { strict as assert } from "node:assert";
import { test } from "node:test";
import { chunkMarkdown } from "./chunker.js";

test("chunkMarkdown: empty input returns no chunks", () => {
	assert.deepEqual(chunkMarkdown("", "x.md"), []);
	assert.deepEqual(chunkMarkdown("   \n\n   ", "x.md"), []);
});

test("chunkMarkdown: splits by headers and tracks header path", () => {
	const md = `# A\n\nintro under A\n\n## B\n\ncontent under B\n\n### C\n\ncontent under C\n\n## D\n\ncontent under D`;
	const chunks = chunkMarkdown(md, "doc.md");
	assert.ok(chunks.length >= 1);
	const paths = chunks.map((c) => c.headerPath);
	assert.ok(paths.some((p) => p.includes("A")));
	assert.ok(paths.some((p) => p.includes("B")));
	assert.ok(paths.some((p) => p.includes("D")));
	for (const c of chunks) {
		assert.equal(c.source, "doc.md");
	}
});

test("chunkMarkdown: header path uses ' > ' separator across levels", () => {
	const md = `# Top\n\nx\n\n## Mid\n\ny\n\n### Leaf\n\nz`;
	const chunks = chunkMarkdown(md, "d.md");
	const leaf = chunks.find((c) => c.content.includes("z"));
	assert.ok(leaf);
	assert.equal(leaf?.headerPath, "Top > Mid > Leaf");
});

test("chunkMarkdown: oversized section splits into multiple chunks at ~6000 chars", () => {
	const big = "paragraph.\n\n".repeat(700);
	const md = `## Big\n\n${big}`;
	const chunks = chunkMarkdown(md, "d.md");
	assert.ok(chunks.length >= 2, `expected multiple chunks, got ${chunks.length}`);
	for (const c of chunks) {
		assert.ok(c.content.length <= 6500, `chunk too big: ${c.content.length}`);
	}
});

test("chunkMarkdown: each header section becomes its own chunk", () => {
	const md = `## A\n\nshort1\n\n## B\n\nshort2\n\n## C\n\nshort3`;
	const chunks = chunkMarkdown(md, "d.md");
	const paths = chunks.map((c) => c.headerPath).sort();
	assert.deepEqual(paths, ["A", "B", "C"]);
});

test("chunkMarkdown: no headers — returns single chunk with source as headerPath", () => {
	const md = "just plain text\n\nwithout headers";
	const chunks = chunkMarkdown(md, "plain.md");
	assert.equal(chunks.length, 1);
	assert.equal(chunks[0].headerPath, "plain.md");
});
