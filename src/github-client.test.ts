import { strict as assert } from "node:assert";
import { test } from "node:test";
import { GitHubClient } from "./github-client.js";
import { VcsForbiddenError, type ReviewRef } from "./vcs-client.js";

interface MockResponse {
	status: number;
	body: unknown;
}

interface RecordedCall {
	url: string;
	method: string;
	headers: Record<string, string>;
	body?: string;
}

function mockFetch(responses: Map<string, MockResponse>): {
	calls: RecordedCall[];
	fetch: typeof globalThis.fetch;
} {
	const calls: RecordedCall[] = [];
	const fn: typeof globalThis.fetch = async (input, init) => {
		const url = typeof input === "string" ? input : (input as URL | Request).toString();
		const method = init?.method ?? "GET";
		const headers: Record<string, string> = {};
		if (init?.headers) {
			for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
				headers[k] = v;
			}
		}
		calls.push({
			url,
			method,
			headers,
			body: typeof init?.body === "string" ? init.body : undefined,
		});

		const resp = responses.get(`${method} ${url}`);
		if (!resp) {
			throw new Error(`Unexpected fetch: ${method} ${url}`);
		}
		return {
			ok: resp.status >= 200 && resp.status < 300,
			status: resp.status,
			text: async () => (typeof resp.body === "string" ? resp.body : JSON.stringify(resp.body)),
			json: async () => resp.body,
		} as unknown as Response;
	};
	return { calls, fetch: fn };
}

function withMockFetch<T>(
	responses: Map<string, MockResponse>,
	fn: (calls: RecordedCall[]) => Promise<T>,
): Promise<T> {
	const original = globalThis.fetch;
	const mock = mockFetch(responses);
	globalThis.fetch = mock.fetch;
	return fn(mock.calls).finally(() => {
		globalThis.fetch = original;
	});
}

test("parseReviewUrl extracts owner/repo/pullNumber from github.com URL", () => {
	const c = new GitHubClient("https://api.github.com", "tok");
	const ref = c.parseReviewUrl("https://github.com/owner/repo/pull/42");
	assert.deepEqual(ref, { kind: "github", owner: "owner", repo: "repo", pullNumber: 42 });
});

test("parseReviewUrl rejects non-PR URL", () => {
	const c = new GitHubClient("https://api.github.com", "tok");
	assert.throws(() => c.parseReviewUrl("https://github.com/owner/repo/issues/1"));
});

test("getReviewDiff fetches PR meta and per-file diff, joins into unified diff", async () => {
	const ref: ReviewRef = { kind: "github", owner: "o", repo: "r", pullNumber: 7 };
	const responses = new Map<string, MockResponse>([
		[
			"GET https://api.github.com/repos/o/r/pulls/7",
			{
				status: 200,
				body: {
					title: "Add feature",
					body: "PR description",
					base: { sha: "base123" },
					head: { sha: "head456" },
				},
			},
		],
		[
			"GET https://api.github.com/repos/o/r/pulls/7/files?per_page=100&page=1",
			{
				status: 200,
				body: [
					{ filename: "a.ts", status: "modified", patch: "@@ -1 +1 @@\n-old\n+new" },
					{ filename: "b.ts", status: "added", patch: "@@ -0,0 +1 @@\n+hello" },
				],
			},
		],
	]);

	await withMockFetch(responses, async (calls) => {
		const c = new GitHubClient("https://api.github.com", "tok");
		const diff = await c.getReviewDiff(ref);

		assert.equal(diff.title, "Add feature");
		assert.equal(diff.description, "PR description");
		assert.equal(diff.baseSha, "base123");
		assert.equal(diff.headSha, "head456");
		assert.match(diff.diff, /diff --git a\/a\.ts b\/a\.ts/);
		assert.match(diff.diff, /diff --git a\/b\.ts b\/b\.ts/);
		assert.match(diff.diff, /\+new/);

		assert.equal(calls.length, 2);
		assert.equal(calls[0].headers["Authorization"], "Bearer tok");
		assert.equal(calls[0].headers["Accept"], "application/vnd.github+json");
	});
});

test("postNote sends POST to issues/{n}/comments with body", async () => {
	const ref: ReviewRef = { kind: "github", owner: "o", repo: "r", pullNumber: 5 };
	const responses = new Map<string, MockResponse>([
		[
			"POST https://api.github.com/repos/o/r/issues/5/comments",
			{ status: 201, body: { id: 999 } },
		],
	]);

	await withMockFetch(responses, async (calls) => {
		const c = new GitHubClient("https://api.github.com", "tok");
		const result = await c.postNote(ref, "review body");
		assert.equal(result.id, 999);
		assert.equal(calls[0].method, "POST");
		assert.equal(JSON.parse(calls[0].body ?? "{}").body, "review body");
	});
});

test("postNote throws VcsForbiddenError on 403", async () => {
	const ref: ReviewRef = { kind: "github", owner: "o", repo: "r", pullNumber: 5 };
	const responses = new Map<string, MockResponse>([
		[
			"POST https://api.github.com/repos/o/r/issues/5/comments",
			{ status: 403, body: { message: "Resource not accessible by integration" } },
		],
	]);

	await withMockFetch(responses, async () => {
		const c = new GitHubClient("https://api.github.com", "tok");
		await assert.rejects(c.postNote(ref, "x"), (err: unknown) => {
			assert.ok(err instanceof VcsForbiddenError);
			assert.equal((err as VcsForbiddenError).status, 403);
			return true;
		});
	});
});

test("postNote throws VcsForbiddenError on 404 (chужой репо без write)", async () => {
	const ref: ReviewRef = { kind: "github", owner: "o", repo: "r", pullNumber: 5 };
	const responses = new Map<string, MockResponse>([
		[
			"POST https://api.github.com/repos/o/r/issues/5/comments",
			{ status: 404, body: { message: "Not Found" } },
		],
	]);

	await withMockFetch(responses, async () => {
		const c = new GitHubClient("https://api.github.com", "tok");
		await assert.rejects(c.postNote(ref, "x"), (err: unknown) => {
			assert.ok(err instanceof VcsForbiddenError);
			assert.equal((err as VcsForbiddenError).status, 404);
			return true;
		});
	});
});
