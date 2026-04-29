import type { Config } from "./config.js";
import { GitHubClient } from "./github-client.js";
import { GitLabClient } from "./gitlab-client.js";
import type { VcsClient } from "./vcs-client.js";

export type ProviderKind = "gitlab" | "github";

export function detectProvider(url: string): ProviderKind {
	const parsed = new URL(url);
	if (parsed.pathname.includes("/-/merge_requests/")) {
		return "gitlab";
	}
	if (/^\/[^/]+\/[^/]+\/pull\/\d+/.test(parsed.pathname)) {
		return "github";
	}
	throw new Error(`Cannot detect VCS provider from URL: ${url}`);
}

export function createVcsClient(provider: ProviderKind, config: Config): VcsClient {
	if (provider === "gitlab") {
		if (!config.gitlabUrl || !config.gitlabToken) {
			throw new Error("GitLab provider requires GITLAB_URL and GITLAB_TOKEN");
		}
		return new GitLabClient(config.gitlabUrl, config.gitlabToken);
	}
	return new GitHubClient(config.githubApiBaseUrl, config.githubToken);
}
