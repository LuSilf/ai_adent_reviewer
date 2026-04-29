import { strict as assert } from "node:assert";
import { test } from "node:test";
import { GitLabClient } from "./gitlab-client.js";
import { VcsForbiddenError, type ReviewRef } from "./vcs-client.js";

interface MockResponse {
	status: number;
	body: unknown;
}

function withMockFetch<T>(
	responses: Map<string, MockResponse>,
	fn: () => Promise<T>,
): Promise<T> {
	const original = globalThis.fetch;
	const mock: typeof globalThis.fetch = async (input, init) => {
		const url = typeof input === "string" ? input : (input as URL | Request).toString();
		const method = init?.method ?? "GET";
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
	globalThis.fetch = mock;
	return fn().finally(() => {
		globalThis.fetch = original;
	});
}

test("parseReviewUrl extracts projectPath/iid from GitLab MR URL", () => {
	const c = new GitLabClient("https://gitlab.example.com", "tok");
	const ref = c.parseReviewUrl("https://gitlab.example.com/group/proj/-/merge_requests/123");
	assert.deepEqual(ref, { kind: "gitlab", projectPath: "group/proj", iid: 123 });
});

test("parseReviewUrl handles nested project path", () => {
	const c = new GitLabClient("https://gitlab.example.com", "tok");
	const ref = c.parseReviewUrl("https://gitlab.example.com/g/sub/proj/-/merge_requests/7");
	assert.deepEqual(ref, { kind: "gitlab", projectPath: "g/sub/proj", iid: 7 });
});

test("getReviewDiff combines MR meta and changes endpoints", async () => {
	const ref: ReviewRef = { kind: "gitlab", projectPath: "group/proj", iid: 11 };
	const responses = new Map<string, MockResponse>([
		[
			"GET https://gitlab.example.com/api/v4/projects/group%2Fproj/merge_requests/11",
			{
				status: 200,
				body: {
					title: "T",
					description: "D",
					diff_refs: { base_sha: "b1", head_sha: "h1" },
				},
			},
		],
		[
			"GET https://gitlab.example.com/api/v4/projects/group%2Fproj/merge_requests/11/changes",
			{
				status: 200,
				body: {
					changes: [
						{ old_path: "x.ts", new_path: "x.ts", diff: "@@ -1 +1 @@\n-a\n+b" },
					],
				},
			},
		],
	]);

	await withMockFetch(responses, async () => {
		const c = new GitLabClient("https://gitlab.example.com", "tok");
		const diff = await c.getReviewDiff(ref);
		assert.equal(diff.title, "T");
		assert.equal(diff.description, "D");
		assert.equal(diff.baseSha, "b1");
		assert.equal(diff.headSha, "h1");
		assert.match(diff.diff, /diff --git a\/x\.ts b\/x\.ts/);
	});
});

test("postNote on 403 throws VcsForbiddenError", async () => {
	const ref: ReviewRef = { kind: "gitlab", projectPath: "g/p", iid: 1 };
	const responses = new Map<string, MockResponse>([
		[
			"POST https://gitlab.example.com/api/v4/projects/g%2Fp/merge_requests/1/notes",
			{ status: 403, body: { message: "forbidden" } },
		],
	]);
	await withMockFetch(responses, async () => {
		const c = new GitLabClient("https://gitlab.example.com", "tok");
		await assert.rejects(c.postNote(ref, "x"), (err: unknown) => {
			assert.ok(err instanceof VcsForbiddenError);
			assert.equal((err as VcsForbiddenError).status, 403);
			return true;
		});
	});
});
