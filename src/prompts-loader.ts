import { readFile } from "node:fs/promises";
import { join } from "node:path";

export interface LoadedPrompts {
	systemBehavior: string;
	files: string[];
}

export async function loadPrompts(promptsDir: string): Promise<LoadedPrompts> {
	const systemBehaviorPath = join(promptsDir, "system-behavior.md");
	const systemBehavior = (await readFile(systemBehaviorPath, "utf-8")).trim();

	if (systemBehavior.length === 0) {
		throw new Error(`Empty system-behavior.md: ${systemBehaviorPath}`);
	}

	return {
		systemBehavior,
		files: [systemBehaviorPath],
	};
}
