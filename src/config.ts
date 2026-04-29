import { config as dotenvConfig } from "dotenv";
import { expand as dotenvExpand } from "dotenv-expand";

dotenvExpand(dotenvConfig());

export interface Config {
	gitlabUrl: string;
	gitlabToken: string;
	githubApiBaseUrl: string;
	githubToken: string;
	llmBaseUrl: string;
	llmApiKey: string;
	llmModel: string;
	llmMaxTokens: number;
	embeddingBaseUrl: string;
	embeddingApiKey: string;
	embeddingModel: string;
	ragEnabled: boolean;
	ragTopK: number;
	rulesDir: string;
	promptsDir: string;
}

function required(name: string): string {
	const value = process.env[name];
	if (!value || value.trim() === "") {
		throw new Error(`Missing required env var: ${name}`);
	}
	return value.trim();
}

function optional(name: string, fallback: string): string {
	const value = process.env[name];
	if (!value || value.trim() === "") {
		return fallback;
	}
	return value.trim();
}

function parseBool(value: string, fallback: boolean): boolean {
	const v = value.trim().toLowerCase();
	if (v === "true" || v === "1" || v === "yes") return true;
	if (v === "false" || v === "0" || v === "no") return false;
	return fallback;
}

function parseInt10(value: string, fallback: number): number {
	const n = Number.parseInt(value, 10);
	return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function loadConfig(): Config {
	return {
		gitlabUrl: optional("GITLAB_URL", "").replace(/\/+$/, ""),
		gitlabToken: optional("GITLAB_TOKEN", ""),
		githubApiBaseUrl: optional("GITHUB_BASE_URL", "https://api.github.com").replace(/\/+$/, ""),
		githubToken: optional("GITHUB_TOKEN", ""),
		llmBaseUrl: required("LLM_BASE_URL").replace(/\/+$/, ""),
		llmApiKey: required("LLM_API_KEY"),
		llmModel: required("LLM_MODEL"),
		llmMaxTokens: parseInt10(optional("LLM_MAX_TOKENS", "16384"), 16384),
		embeddingBaseUrl: optional("EMBEDDING_BASE_URL", "").replace(/\/+$/, ""),
		embeddingApiKey: optional("EMBEDDING_API_KEY", ""),
		embeddingModel: optional("EMBEDDING_MODEL", ""),
		ragEnabled: parseBool(optional("RAG_ENABLED", "true"), true),
		ragTopK: parseInt10(optional("RAG_TOP_K", "5"), 5),
		rulesDir: required("RULES_DIR"),
		promptsDir: required("PROMPTS_DIR"),
	};
}
