import { strict as assert } from "node:assert";
import { test } from "node:test";
import { detectProvider } from "./vcs-factory.js";

test("detectProvider — GitHub PR URL", () => {
	assert.equal(detectProvider("https://github.com/owner/repo/pull/42"), "github");
});

test("detectProvider — GitLab MR URL", () => {
	assert.equal(detectProvider("https://gitlab.example.com/group/proj/-/merge_requests/123"), "gitlab");
});

test("detectProvider — GitHub Enterprise host", () => {
	assert.equal(detectProvider("https://github.enterprise.io/team/svc/pull/9"), "github");
});

test("detectProvider — nested GitLab project path", () => {
	assert.equal(
		detectProvider("https://gitlab.com/group/sub/proj/-/merge_requests/7"),
		"gitlab",
	);
});

test("detectProvider — unknown host throws", () => {
	assert.throws(() => detectProvider("https://bitbucket.org/owner/repo/pull-requests/1"));
});

test("detectProvider — non-PR github URL throws", () => {
	assert.throws(() => detectProvider("https://github.com/owner/repo/issues/1"));
});
