import type {
	GitLabRef,
	PostNoteResult,
	ReviewDiff,
	ReviewRef,
	VcsClient,
} from "./vcs-client.js";
import { VcsForbiddenError } from "./vcs-client.js";

export class GitLabClient implements VcsClient {
	readonly providerKind = "gitlab" as const;

	constructor(
		private readonly baseUrl: string,
		private readonly token: string,
	) {}

	parseReviewUrl(url: string): GitLabRef {
		const parsed = new URL(url);
		const match = parsed.pathname.match(/^\/(.+?)\/-\/merge_requests\/(\d+)/);
		if (!match) {
			throw new Error(`Not a GitLab MR URL: ${url}`);
		}
		return { kind: "gitlab", projectPath: match[1], iid: Number(match[2]) };
	}

	async getReviewDiff(ref: ReviewRef): Promise<ReviewDiff> {
		const gl = ensureGitLab(ref);
		const mr = await this.api<{
			title: string;
			description: string | null;
			diff_refs: { base_sha: string; head_sha: string };
		}>(`/projects/${encodeURIComponent(gl.projectPath)}/merge_requests/${gl.iid}`);

		const changes = await this.api<{
			changes: { old_path: string; new_path: string; diff: string }[];
		}>(`/projects/${encodeURIComponent(gl.projectPath)}/merge_requests/${gl.iid}/changes`);

		const diffParts = changes.changes.map((c) => {
			const header = `diff --git a/${c.old_path} b/${c.new_path}`;
			return `${header}\n${c.diff}`;
		});

		return {
			diff: diffParts.join("\n"),
			baseSha: mr.diff_refs.base_sha,
			headSha: mr.diff_refs.head_sha,
			title: mr.title,
			description: mr.description ?? "",
		};
	}

	async postNote(ref: ReviewRef, body: string): Promise<PostNoteResult> {
		const gl = ensureGitLab(ref);
		return this.api<{ id: number }>(
			`/projects/${encodeURIComponent(gl.projectPath)}/merge_requests/${gl.iid}/notes`,
			{
				method: "POST",
				body: JSON.stringify({ body }),
			},
		);
	}

	private async api<T>(path: string, init?: RequestInit): Promise<T> {
		const url = `${this.baseUrl}/api/v4${path}`;
		const response = await fetch(url, {
			...init,
			headers: {
				"PRIVATE-TOKEN": this.token,
				"Content-Type": "application/json",
				...(init?.headers ?? {}),
			},
		});
		if (!response.ok) {
			const text = await response.text().catch(() => "");
			if (response.status === 401 || response.status === 403 || response.status === 404) {
				if (init?.method && init.method !== "GET") {
					throw new VcsForbiddenError(
						`GitLab API ${init.method} ${path} → ${response.status}: ${text}`,
						response.status,
					);
				}
			}
			throw new Error(`GitLab API ${init?.method ?? "GET"} ${path} → ${response.status}: ${text}`);
		}
		return response.json() as Promise<T>;
	}
}

function ensureGitLab(ref: ReviewRef): GitLabRef {
	if (ref.kind !== "gitlab") {
		throw new Error(`Expected GitLab ref, got ${ref.kind}`);
	}
	return ref;
}
