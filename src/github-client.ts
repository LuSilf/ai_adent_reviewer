import type {
	GitHubRef,
	PostNoteResult,
	ReviewDiff,
	ReviewRef,
	VcsClient,
} from "./vcs-client.js";
import { VcsForbiddenError } from "./vcs-client.js";

interface GitHubFile {
	filename: string;
	previous_filename?: string;
	status: string;
	patch?: string;
}

interface GitHubPull {
	title: string;
	body: string | null;
	base: { sha: string };
	head: { sha: string };
}

export class GitHubClient implements VcsClient {
	readonly providerKind = "github" as const;

	constructor(
		private readonly apiBaseUrl: string,
		private readonly token: string,
	) {}

	parseReviewUrl(url: string): GitHubRef {
		const parsed = new URL(url);
		const match = parsed.pathname.match(/^\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
		if (!match) {
			throw new Error(`Not a GitHub PR URL: ${url}`);
		}
		return {
			kind: "github",
			owner: match[1],
			repo: match[2],
			pullNumber: Number(match[3]),
		};
	}

	async getReviewDiff(ref: ReviewRef): Promise<ReviewDiff> {
		const gh = ensureGitHub(ref);
		const pull = await this.api<GitHubPull>(`/repos/${gh.owner}/${gh.repo}/pulls/${gh.pullNumber}`);

		const files = await this.fetchAllFiles(gh);
		const diffParts = files.map((f) => {
			const oldPath = f.previous_filename ?? f.filename;
			const header = `diff --git a/${oldPath} b/${f.filename}`;
			const patch = f.patch ?? "(binary or no patch available)";
			return `${header}\n${patch}`;
		});

		return {
			diff: diffParts.join("\n"),
			baseSha: pull.base.sha,
			headSha: pull.head.sha,
			title: pull.title,
			description: pull.body ?? "",
		};
	}

	async postNote(ref: ReviewRef, body: string): Promise<PostNoteResult> {
		const gh = ensureGitHub(ref);
		const result = await this.api<{ id: number }>(
			`/repos/${gh.owner}/${gh.repo}/issues/${gh.pullNumber}/comments`,
			{
				method: "POST",
				body: JSON.stringify({ body }),
			},
		);
		return { id: result.id };
	}

	private async fetchAllFiles(gh: GitHubRef): Promise<GitHubFile[]> {
		const files: GitHubFile[] = [];
		const perPage = 100;
		for (let page = 1; page <= 30; page++) {
			const chunk = await this.api<GitHubFile[]>(
				`/repos/${gh.owner}/${gh.repo}/pulls/${gh.pullNumber}/files?per_page=${perPage}&page=${page}`,
			);
			files.push(...chunk);
			if (chunk.length < perPage) break;
		}
		return files;
	}

	private async api<T>(path: string, init?: RequestInit): Promise<T> {
		const url = `${this.apiBaseUrl}${path}`;
		const headers: Record<string, string> = {
			"Accept": "application/vnd.github+json",
			"X-GitHub-Api-Version": "2022-11-28",
			"Content-Type": "application/json",
		};
		if (this.token) {
			headers["Authorization"] = `Bearer ${this.token}`;
		}
		const response = await fetch(url, {
			...init,
			headers: {
				...headers,
				...(init?.headers ?? {}),
			},
		});
		if (!response.ok) {
			const text = await response.text().catch(() => "");
			if (response.status === 401 || response.status === 403 || response.status === 404) {
				if (init?.method && init.method !== "GET") {
					throw new VcsForbiddenError(
						`GitHub API ${init.method} ${path} → ${response.status}: ${text}`,
						response.status,
					);
				}
			}
			throw new Error(`GitHub API ${init?.method ?? "GET"} ${path} → ${response.status}: ${text}`);
		}
		return response.json() as Promise<T>;
	}
}

function ensureGitHub(ref: ReviewRef): GitHubRef {
	if (ref.kind !== "github") {
		throw new Error(`Expected GitHub ref, got ${ref.kind}`);
	}
	return ref;
}
