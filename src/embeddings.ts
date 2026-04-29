export interface EmbeddingsConfig {
	baseUrl: string;
	apiKey: string;
	model: string;
}

export interface EmbeddingsClient {
	embed(inputs: string[]): Promise<Float32Array[]>;
}

interface OpenAiEmbeddingsResponse {
	data: { embedding: number[]; index: number }[];
}

export function createEmbeddingsClient(config: EmbeddingsConfig): EmbeddingsClient {
	if (!config.baseUrl) throw new Error("EMBEDDING_BASE_URL is required when RAG is enabled");
	if (!config.model) throw new Error("EMBEDDING_MODEL is required when RAG is enabled");

	return {
		async embed(inputs: string[]): Promise<Float32Array[]> {
			if (inputs.length === 0) return [];
			const url = `${config.baseUrl}/embeddings`;
			const response = await fetch(url, {
				method: "POST",
				headers: {
					"Authorization": `Bearer ${config.apiKey}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					model: config.model,
					input: inputs,
				}),
			});
			if (!response.ok) {
				const text = await response.text().catch(() => "");
				throw new Error(`Embeddings API ${response.status}: ${text}`);
			}
			const json = (await response.json()) as OpenAiEmbeddingsResponse;
			if (!Array.isArray(json.data)) {
				throw new Error("Embeddings API: malformed response (no data array)");
			}
			const sorted = [...json.data].sort((a, b) => a.index - b.index);
			return sorted.map((d) => Float32Array.from(d.embedding));
		},
	};
}
