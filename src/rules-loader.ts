import { readdir, readFile } from "node:fs/promises";
import { join, basename } from "node:path";
import { chunkMarkdown, type Chunk } from "./chunker.js";

export interface LoadedRules {
	content: string;
	files: string[];
	chunks: Chunk[];
}

export async function loadRules(rulesDir: string): Promise<LoadedRules> {
	const entries = await readdir(rulesDir, { withFileTypes: true, recursive: true });
	const mdFiles = entries
		.filter((e) => e.isFile() && e.name.endsWith(".md"))
		.map((e) => join(e.parentPath ?? rulesDir, e.name))
		.sort();

	if (mdFiles.length === 0) {
		throw new Error(`No .md files found in rules dir: ${rulesDir}`);
	}

	const fileContents = await Promise.all(
		mdFiles.map(async (path) => ({ path, body: await readFile(path, "utf-8") })),
	);

	const contentBlocks = fileContents.map(
		({ path, body }) => `### Rule file: ${path}\n\n${body}`,
	);

	const chunks = fileContents.flatMap(({ path, body }) =>
		chunkMarkdown(body, basename(path)),
	);

	return {
		content: contentBlocks.join("\n\n---\n\n"),
		files: mdFiles,
		chunks,
	};
}
