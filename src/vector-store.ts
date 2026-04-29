import type { Chunk } from "./chunker.js";

export interface IndexedChunk extends Chunk {
	embedding: Float32Array;
}

export interface SearchHit {
	chunk: Chunk;
	score: number;
}

export class InMemoryVectorStore {
	private readonly entries: IndexedChunk[] = [];

	add(chunk: Chunk, embedding: Float32Array): void {
		this.entries.push({ ...chunk, embedding });
	}

	addMany(chunks: Chunk[], embeddings: Float32Array[]): void {
		if (chunks.length !== embeddings.length) {
			throw new Error(`addMany: chunks and embeddings length mismatch (${chunks.length} vs ${embeddings.length})`);
		}
		for (let i = 0; i < chunks.length; i++) {
			this.add(chunks[i], embeddings[i]);
		}
	}

	size(): number {
		return this.entries.length;
	}

	search(query: Float32Array, k: number): SearchHit[] {
		if (this.entries.length === 0 || k <= 0) return [];
		const scored = this.entries.map((e) => ({
			chunk: { content: e.content, source: e.source, headerPath: e.headerPath },
			score: cosineSimilarity(query, e.embedding),
		}));
		scored.sort((a, b) => b.score - a.score);
		return scored.slice(0, k);
	}
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
	if (a.length !== b.length) {
		throw new Error(`cosineSimilarity: dim mismatch (${a.length} vs ${b.length})`);
	}
	let dot = 0;
	let na = 0;
	let nb = 0;
	for (let i = 0; i < a.length; i++) {
		dot += a[i] * b[i];
		na += a[i] * a[i];
		nb += b[i] * b[i];
	}
	const denom = Math.sqrt(na) * Math.sqrt(nb);
	if (denom === 0) return 0;
	return dot / denom;
}
