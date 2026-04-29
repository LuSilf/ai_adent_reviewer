import { stream, type AssistantMessageEvent, type Context, type Model } from "@mariozechner/pi-ai";

export interface LlmConfig {
	baseUrl: string;
	apiKey: string;
	modelId: string;
	maxTokens?: number;
}

const DEFAULT_MAX_TOKENS = 16_384;

export interface LlmResult {
	text: string;
	inputTokens: number;
	outputTokens: number;
	cost: number;
	stopReason: string;
	errorMessage?: string;
}

export interface LlmHooks {
	onEvent?: (event: AssistantMessageEvent) => void | Promise<void>;
}

export async function runReview(
	llm: LlmConfig,
	systemPrompt: string,
	userContent: string,
	hooks: LlmHooks = {},
): Promise<LlmResult> {
	const model: Model<"openai-completions"> = {
		id: llm.modelId,
		name: llm.modelId,
		api: "openai-completions",
		provider: "openai",
		baseUrl: llm.baseUrl,
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 128_000,
		maxTokens: llm.maxTokens ?? DEFAULT_MAX_TOKENS,
	};

	const context: Context = {
		systemPrompt,
		messages: [
			{
				role: "user",
				content: [{ type: "text", text: userContent }],
				timestamp: Date.now(),
			},
		],
	};

	const events = stream(model, context, {
		apiKey: llm.apiKey,
		temperature: 0.2,
		maxTokens: llm.maxTokens ?? DEFAULT_MAX_TOKENS,
	});

	if (hooks.onEvent) {
		(async () => {
			for await (const event of events) {
				await hooks.onEvent?.(event);
			}
		})().catch(() => {
			// события больше не интересны — финал придёт через .result()
		});
	}

	const message = await events.result();

	const text = message.content
		.filter((block): block is { type: "text"; text: string } => block.type === "text")
		.map((block) => block.text)
		.join("\n")
		.trim();

	return {
		text,
		inputTokens: message.usage.input,
		outputTokens: message.usage.output,
		cost: message.usage.cost.total,
		stopReason: message.stopReason,
		errorMessage: message.errorMessage,
	};
}
