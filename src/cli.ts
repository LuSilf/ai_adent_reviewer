#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AssistantMessageEvent } from "@mariozechner/pi-ai";
import { loadConfig, type Config } from "./config.js";
import { createEmbeddingsClient } from "./embeddings.js";
import { parseReview, renderMarkdown, renderParseFailure } from "./findings.js";
import { withMarker } from "./identity.js";
import { runReview } from "./llm-runner.js";
import { loadPrompts } from "./prompts-loader.js";
import {
	buildRagPipeline,
	extractChangedFiles,
	formatAugmentation,
	type RetrievalResult,
} from "./rag-retrieval.js";
import { loadRules, type LoadedRules } from "./rules-loader.js";
import { openTelemetry } from "./telemetry.js";
import { VcsForbiddenError, type ReviewDiff, type ReviewRef } from "./vcs-client.js";
import { createVcsClient, detectProvider } from "./vcs-factory.js";

interface CliArgs {
	url: string;
	dryRun: boolean;
}

function parseArgs(argv: string[]): CliArgs {
	let url: string | undefined;
	let dryRun = false;
	for (const arg of argv.slice(2)) {
		if (arg === "--dry-run" || arg === "--no-post") {
			dryRun = true;
		} else if (arg.startsWith("--")) {
			throw new Error(`Unknown flag: ${arg}`);
		} else if (!url) {
			url = arg;
		} else {
			throw new Error(`Unexpected positional arg: ${arg}`);
		}
	}
	if (!url) {
		throw new Error("Usage: pi-reviewer <pr-or-mr-url> [--dry-run]");
	}
	return { url, dryRun };
}

function buildUserPrompt(mr: ReviewDiff): string {
	return [
		`# Review target: ${mr.title}`,
		"",
		`base: ${mr.baseSha}`,
		`head: ${mr.headSha}`,
		"",
		"## Описание",
		mr.description || "_(пусто)_",
		"",
		"## Diff",
		"```diff",
		mr.diff,
		"```",
		"",
		"Проверь diff на соответствие правилам и на явные баги. Ответ — строго JSON по схеме из системного промпта. Никакого текста вокруг JSON.",
	].join("\n");
}

function buildSummary(reviewText: string, elapsedMs: number, cost: number, inTokens: number, outTokens: number): string {
	const elapsedSec = (elapsedMs / 1000).toFixed(1);
	const costStr = cost > 0 ? `$${cost.toFixed(4)}` : "cost unknown";
	return [
		reviewText,
		"",
		"---",
		`*${elapsedSec}s · ${inTokens} in / ${outTokens} out tokens · ${costStr}*`,
	].join("\n");
}

function streamEventToStderr(event: AssistantMessageEvent): void {
	switch (event.type) {
		case "start":
			process.stderr.write("\n[llm] --- start ---\n");
			break;
		case "thinking_start":
			process.stderr.write("\n[thinking] ");
			break;
		case "thinking_delta":
			process.stderr.write(event.delta);
			break;
		case "thinking_end":
			process.stderr.write("\n");
			break;
		case "text_start":
			process.stderr.write("\n[text] ");
			break;
		case "text_delta":
			process.stderr.write(event.delta);
			break;
		case "text_end":
			process.stderr.write("\n");
			break;
		case "toolcall_start":
			process.stderr.write("\n[tool_call] ");
			break;
		case "toolcall_delta":
			process.stderr.write(event.delta);
			break;
		case "toolcall_end":
			process.stderr.write(`\n[tool_call done] ${event.toolCall.name}(${JSON.stringify(event.toolCall.arguments)})\n`);
			break;
		case "done":
			process.stderr.write(`\n[llm] --- done (${event.reason}) ---\n`);
			break;
		case "error":
			process.stderr.write(`\n[llm] --- error (${event.reason}): ${event.error.errorMessage ?? ""} ---\n`);
			break;
	}
}

async function buildSystemPrompt(
	systemBehavior: string,
	rules: LoadedRules,
	mr: ReviewDiff,
	config: Config,
): Promise<{ systemPrompt: string; retrieval: RetrievalResult | null }> {
	if (!config.ragEnabled) {
		return {
			systemPrompt: `${systemBehavior}\n\n## Правила проекта\n\n${rules.content}`,
			retrieval: null,
		};
	}

	const embeddings = createEmbeddingsClient({
		baseUrl: config.embeddingBaseUrl,
		apiKey: config.embeddingApiKey,
		model: config.embeddingModel,
	});

	const pipeline = await buildRagPipeline(rules.chunks, embeddings);
	const changedFiles = extractChangedFiles(mr.diff);
	const retrieval = await pipeline.retrieve(
		{ changedFiles, diffPreview: mr.diff },
		config.ragTopK,
	);

	const augmentation = formatAugmentation(retrieval.hits);
	const systemPrompt = `${systemBehavior}\n\n${augmentation}`;
	return { systemPrompt, retrieval };
}

function refSlug(ref: ReviewRef): string {
	if (ref.kind === "gitlab") {
		return `gitlab-${ref.projectPath.replace(/[/]/g, "_")}-${ref.iid}`;
	}
	return `github-${ref.owner}-${ref.repo}-${ref.pullNumber}`;
}

async function writeDryRun(slug: string, body: string): Promise<string> {
	const path = join("logs", `dry-run-${slug}.md`);
	await mkdir("logs", { recursive: true });
	await writeFile(path, body, "utf-8");
	return path;
}

async function main(): Promise<void> {
	const args = parseArgs(process.argv);
	const provider = detectProvider(args.url);

	const config = loadConfig();
	const vcs = createVcsClient(provider, config);
	const ref = vcs.parseReviewUrl(args.url);

	const started = Date.now();
	const slug = refSlug(ref);
	const logPath = join("logs", `${slug}-${started}.jsonl`);
	const telemetry = await openTelemetry(logPath, {
		url: args.url,
		provider,
		ref,
		model: config.llmModel,
		llmBaseUrl: config.llmBaseUrl,
		dryRun: args.dryRun,
	});

	console.error(`[pi-reviewer] provider=${provider} ref=${slug} dryRun=${args.dryRun}`);
	console.error(`[pi-reviewer] log → ${telemetry.logPath}`);

	try {
		const [prompts, rules, mr] = await Promise.all([
			loadPrompts(config.promptsDir),
			loadRules(config.rulesDir),
			vcs.getReviewDiff(ref),
		]);
		console.error(`[pi-reviewer] prompts loaded: ${prompts.files.length} files`);
		console.error(`[pi-reviewer] rules loaded: ${rules.files.length} files, ${rules.chunks.length} chunks`);
		console.error(
			`[pi-reviewer] diff: ${mr.diff.length} chars, base=${mr.baseSha.slice(0, 8)} head=${mr.headSha.slice(0, 8)}`,
		);

		const { systemPrompt, retrieval } = await buildSystemPrompt(
			prompts.systemBehavior,
			rules,
			mr,
			config,
		);
		if (retrieval) {
			console.error(
				`[pi-reviewer] RAG: indexed=${retrieval.indexSize}, retrieved top-${retrieval.hits.length}`,
			);
			await telemetry.logMeta("rag:retrieval", retrieval);
		} else {
			console.error("[pi-reviewer] RAG disabled — full ruleset in system prompt");
		}
		const userPrompt = buildUserPrompt(mr);

		await telemetry.logMeta("review:loaded", {
			title: mr.title,
			description: mr.description,
			baseSha: mr.baseSha,
			headSha: mr.headSha,
			diffChars: mr.diff.length,
			rulesFiles: rules.files,
			promptsFiles: prompts.files,
		});
		await telemetry.logMeta("prompt:system", { content: systemPrompt });
		await telemetry.logMeta("prompt:user", { content: userPrompt });

		console.error(`[pi-reviewer] calling LLM (${config.llmModel})...`);

		const result = await runReview(
			{
				baseUrl: config.llmBaseUrl,
				apiKey: config.llmApiKey,
				modelId: config.llmModel,
				maxTokens: config.llmMaxTokens,
			},
			systemPrompt,
			userPrompt,
			{
				onEvent: async (event) => {
					streamEventToStderr(event);
					await telemetry.logEvent(event);
				},
			},
		);

		const elapsed = Date.now() - started;
		console.error(
			`\n[pi-reviewer] LLM done: stop=${result.stopReason}, text=${result.text.length} chars, ` +
				`${result.inputTokens} in / ${result.outputTokens} out tokens, $${result.cost.toFixed(4)}`,
		);
		if (result.errorMessage) {
			console.error(`[pi-reviewer] LLM errorMessage: ${result.errorMessage}`);
		}

		await telemetry.logMeta("llm:result", result);

		if (result.text.trim().length === 0) {
			console.error("[pi-reviewer] LLM returned empty text — not posting note");
			await telemetry.close();
			process.exit(1);
		}

		const parsed = parseReview(result.text);
		await telemetry.logMeta("findings:parsed", parsed);

		let reviewBody: string;
		if (parsed.ok) {
			console.error(
				`[pi-reviewer] parsed OK: verdict=${parsed.payload.verdict}, findings=${parsed.payload.findings.length}`,
			);
			reviewBody = renderMarkdown(parsed.payload);
		} else {
			console.error(`[pi-reviewer] JSON parse failed: ${parsed.error} — posting raw text with warning`);
			reviewBody = renderParseFailure(parsed);
		}

		const body = withMarker(
			buildSummary(reviewBody, elapsed, result.cost, result.inputTokens, result.outputTokens),
		);

		if (args.dryRun) {
			const path = await writeDryRun(slug, body);
			await telemetry.logMeta("dry-run:saved", { path, bodyChars: body.length });
			console.error(`[pi-reviewer] dry-run → ${path}`);
		} else {
			try {
				const note = await vcs.postNote(ref, body);
				await telemetry.logMeta("vcs:note_posted", { id: note.id, bodyChars: body.length });
				console.error(`[pi-reviewer] posted note id=${note.id}`);
			} catch (err) {
				if (err instanceof VcsForbiddenError) {
					console.error(
						`[pi-reviewer] postNote forbidden (HTTP ${err.status}): no write access; falling back to dry-run`,
					);
					const path = await writeDryRun(slug, body);
					await telemetry.logMeta("dry-run:fallback", {
						path,
						bodyChars: body.length,
						status: err.status,
						reason: err.message,
					});
					console.error(`[pi-reviewer] dry-run → ${path}`);
				} else {
					throw err;
				}
			}
		}
	} finally {
		await telemetry.close();
	}
}

main().catch((err) => {
	console.error("\n[pi-reviewer] failed:", err instanceof Error ? err.message : err);
	process.exit(1);
});
