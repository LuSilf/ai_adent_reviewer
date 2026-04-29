import type { Chunk } from "./chunker.js";
import type { EmbeddingsClient } from "./embeddings.js";
import { InMemoryVectorStore, type SearchHit } from "./vector-store.js";

export interface RetrievalContext {
	changedFiles: string[];
	diffPreview: string;
}

export interface RetrievalResult {
	enabled: boolean;
	hits: SearchHit[];
	queryText: string;
	indexSize: number;
}

export interface RagPipeline {
	indexSize: number;
	retrieve(ctx: RetrievalContext, k: number): Promise<RetrievalResult>;
}

const QUERY_DIFF_PREVIEW_CHARS = 500;

export function buildQueryText(ctx: RetrievalContext): string {
	const filesBlock = ctx.changedFiles.length > 0
		? `Changed files:\n${ctx.changedFiles.join("\n")}`
		: "Changed files: (none)";
	const preview = ctx.diffPreview.slice(0, QUERY_DIFF_PREVIEW_CHARS);
	return `${filesBlock}\n\nDiff preview:\n${preview}`;
}

export async function buildRagPipeline(
	chunks: Chunk[],
	embeddings: EmbeddingsClient,
): Promise<RagPipeline> {
	const store = new InMemoryVectorStore();
	if (chunks.length > 0) {
		const vectors = await embeddings.embed(chunks.map((c) => c.content));
		store.addMany(chunks, vectors);
	}

	return {
		indexSize: store.size(),
		async retrieve(ctx: RetrievalContext, k: number): Promise<RetrievalResult> {
			const queryText = buildQueryText(ctx);
			if (store.size() === 0 || k <= 0) {
				return { enabled: true, hits: [], queryText, indexSize: store.size() };
			}
			const [queryEmbedding] = await embeddings.embed([queryText]);
			const hits = store.search(queryEmbedding, k);
			return { enabled: true, hits, queryText, indexSize: store.size() };
		},
	};
}

export function formatAugmentation(hits: SearchHit[]): string {
	if (hits.length === 0) {
		return "## Правила, релевантные к этому PR (RAG)\n\n_(не найдено)_";
	}
	const blocks = hits.map((hit, i) => {
		const score = hit.score.toFixed(3);
		const header = `### ${i + 1}. ${hit.chunk.headerPath} (similarity ${score}, source: \`${hit.chunk.source}\`)`;
		return `${header}\n\n${hit.chunk.content}`;
	});
	return ["## Правила, релевантные к этому PR (RAG top-K)", "", ...blocks].join("\n\n");
}

export function extractChangedFiles(diff: string): string[] {
	const set = new Set<string>();
	const re = /^diff --git a\/(.+?) b\/(.+?)$/gm;
	for (const match of diff.matchAll(re)) {
		set.add(match[2]);
	}
	return [...set];
}
