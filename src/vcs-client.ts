export interface GitLabRef {
	kind: "gitlab";
	projectPath: string;
	iid: number;
}

export interface GitHubRef {
	kind: "github";
	owner: string;
	repo: string;
	pullNumber: number;
}

export type ReviewRef = GitLabRef | GitHubRef;

export interface ReviewDiff {
	diff: string;
	baseSha: string;
	headSha: string;
	title: string;
	description: string;
}

export interface PostNoteResult {
	id: number | string;
}

export interface VcsClient {
	readonly providerKind: ReviewRef["kind"];
	parseReviewUrl(url: string): ReviewRef;
	getReviewDiff(ref: ReviewRef): Promise<ReviewDiff>;
	postNote(ref: ReviewRef, body: string): Promise<PostNoteResult>;
}

export class VcsForbiddenError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
		this.name = "VcsForbiddenError";
	}
}
