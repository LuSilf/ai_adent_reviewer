import { strict as assert } from "node:assert";
import { test } from "node:test";
import { cosineSimilarity, InMemoryVectorStore } from "./vector-store.js";

test("cosineSimilarity: identical vectors → 1", () => {
	const v = Float32Array.from([1, 2, 3]);
	assert.equal(cosineSimilarity(v, v), 1);
});

test("cosineSimilarity: orthogonal → 0", () => {
	const a = Float32Array.from([1, 0]);
	const b = Float32Array.from([0, 1]);
	assert.equal(cosineSimilarity(a, b), 0);
});

test("cosineSimilarity: opposite → -1", () => {
	const a = Float32Array.from([1, 0]);
	const b = Float32Array.from([-1, 0]);
	assert.equal(cosineSimilarity(a, b), -1);
});

test("cosineSimilarity: dim mismatch throws", () => {
	assert.throws(() =>
		cosineSimilarity(Float32Array.from([1, 2]), Float32Array.from([1, 2, 3])),
	);
});

test("InMemoryVectorStore.search: empty store returns []", () => {
	const s = new InMemoryVectorStore();
	const hits = s.search(Float32Array.from([1, 0]), 5);
	assert.deepEqual(hits, []);
});

test("InMemoryVectorStore: top-K returns most similar in order", () => {
	const store = new InMemoryVectorStore();
	store.add({ content: "a", source: "s", headerPath: "A" }, Float32Array.from([1, 0, 0]));
	store.add({ content: "b", source: "s", headerPath: "B" }, Float32Array.from([0, 1, 0]));
	store.add({ content: "c", source: "s", headerPath: "C" }, Float32Array.from([0.9, 0.1, 0]));

	const hits = store.search(Float32Array.from([1, 0, 0]), 2);
	assert.equal(hits.length, 2);
	assert.equal(hits[0].chunk.headerPath, "A");
	assert.equal(hits[1].chunk.headerPath, "C");
	assert.ok(hits[0].score > hits[1].score);
});

test("InMemoryVectorStore: k larger than store returns all", () => {
	const store = new InMemoryVectorStore();
	store.add({ content: "a", source: "s", headerPath: "A" }, Float32Array.from([1, 0]));
	const hits = store.search(Float32Array.from([1, 0]), 10);
	assert.equal(hits.length, 1);
});

test("InMemoryVectorStore.addMany: length mismatch throws", () => {
	const store = new InMemoryVectorStore();
	assert.throws(() =>
		store.addMany(
			[{ content: "x", source: "s", headerPath: "X" }],
			[Float32Array.from([1]), Float32Array.from([2])],
		),
	);
});
