import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { Chunk } from "./chunker.js";
import type { EmbeddingsClient } from "./embeddings.js";
import {
	buildQueryText,
	buildRagPipeline,
	extractChangedFiles,
	formatAugmentation,
} from "./rag-retrieval.js";

function fakeEmbeddings(map: Record<string, number[]>): EmbeddingsClient {
	return {
		async embed(inputs) {
			return inputs.map((s) => {
				const v = map[s];
				if (!v) throw new Error(`no fixture for: ${s.slice(0, 50)}`);
				return Float32Array.from(v);
			});
		},
	};
}

test("buildQueryText combines changed files and diff preview", () => {
	const text = buildQueryText({
		changedFiles: ["a.ts", "b.kt"],
		diffPreview: "@@ -1 +1 @@\n-old\n+new",
	});
	assert.match(text, /Changed files:/);
	assert.match(text, /a\.ts/);
	assert.match(text, /b\.kt/);
	assert.match(text, /Diff preview:/);
	assert.match(text, /\+new/);
});

test("buildQueryText truncates long diff to 500 chars", () => {
	const big = "x".repeat(2000);
	const text = buildQueryText({ changedFiles: [], diffPreview: big });
	const previewLen = text.split("Diff preview:\n")[1]?.length ?? 0;
	assert.ok(previewLen <= 500);
});

test("extractChangedFiles parses unified diff headers", () => {
	const diff = `diff --git a/src/foo.ts b/src/foo.ts
@@ -1 +1 @@
-old
+new
diff --git a/src/bar.kt b/src/baz.kt
@@ -1 +1 @@
-x
+y`;
	const files = extractChangedFiles(diff);
	assert.deepEqual(files.sort(), ["src/baz.kt", "src/foo.ts"]);
});

test("formatAugmentation handles empty hits", () => {
	const out = formatAugmentation([]);
	assert.match(out, /Правила, релевантные к этому PR/);
	assert.match(out, /не найдено/);
});

test("formatAugmentation includes header path, source and similarity", () => {
	const out = formatAugmentation([
		{
			chunk: { content: "rule body", source: "k.md", headerPath: "K > Recipe 1" },
			score: 0.789,
		},
	]);
	assert.match(out, /K > Recipe 1/);
	assert.match(out, /k\.md/);
	assert.match(out, /0\.789/);
	assert.match(out, /rule body/);
});

test("buildRagPipeline: zero chunks → empty hits, no embed call for index", async () => {
	let called = 0;
	const client: EmbeddingsClient = {
		async embed(inputs) {
			called++;
			return inputs.map(() => Float32Array.from([1, 0]));
		},
	};
	const pipe = await buildRagPipeline([], client);
	assert.equal(pipe.indexSize, 0);
	const result = await pipe.retrieve({ changedFiles: [], diffPreview: "x" }, 5);
	assert.equal(result.hits.length, 0);
	assert.equal(called, 0);
});

test("buildRagPipeline: retrieval returns top-K by similarity", async () => {
	const chunks: Chunk[] = [
		{ content: "kotlin rule", source: "k.md", headerPath: "kotlin" },
		{ content: "sql rule", source: "s.md", headerPath: "sql" },
	];
	const client = fakeEmbeddings({
		"kotlin rule": [1, 0],
		"sql rule": [0, 1],
		"Changed files:\nfoo.kt\n\nDiff preview:\n+kotlin code": [1, 0],
	});

	const pipe = await buildRagPipeline(chunks, client);
	assert.equal(pipe.indexSize, 2);
	const result = await pipe.retrieve(
		{ changedFiles: ["foo.kt"], diffPreview: "+kotlin code" },
		1,
	);
	assert.equal(result.hits.length, 1);
	assert.equal(result.hits[0].chunk.headerPath, "kotlin");
	assert.ok(result.hits[0].score > 0.99);
});
