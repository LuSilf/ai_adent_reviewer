export interface Chunk {
	content: string;
	source: string;
	headerPath: string;
}

const MAX_CHUNK_CHARS = 6000;

interface RawSection {
	headerPath: string;
	content: string;
}

function splitByHeaders(markdown: string): RawSection[] {
	const lines = markdown.split("\n");
	const sections: RawSection[] = [];
	const headerStack: string[] = [];
	let buffer: string[] = [];
	let currentPath = "";

	const flush = () => {
		const content = buffer.join("\n").trim();
		if (content.length > 0) {
			sections.push({ headerPath: currentPath, content });
		}
		buffer = [];
	};

	for (const line of lines) {
		const headerMatch = line.match(/^(#{1,6})\s+(.+?)\s*$/);
		if (headerMatch) {
			flush();
			const level = headerMatch[1].length;
			const title = headerMatch[2].trim();
			headerStack.length = level - 1;
			headerStack[level - 1] = title;
			currentPath = headerStack.filter(Boolean).join(" > ");
			continue;
		}
		buffer.push(line);
	}
	flush();
	return sections;
}

function splitOversized(section: RawSection): RawSection[] {
	if (section.content.length <= MAX_CHUNK_CHARS) return [section];
	const paragraphs = section.content.split(/\n\s*\n/);
	const out: RawSection[] = [];
	let buf = "";
	const push = () => {
		if (buf.trim().length > 0) {
			out.push({ headerPath: section.headerPath, content: buf.trim() });
			buf = "";
		}
	};
	for (const p of paragraphs) {
		if (buf.length + p.length + 2 > MAX_CHUNK_CHARS && buf.length > 0) {
			push();
		}
		buf = buf.length > 0 ? `${buf}\n\n${p}` : p;
	}
	push();
	return out;
}

export function chunkMarkdown(markdown: string, source: string): Chunk[] {
	if (markdown.trim().length === 0) return [];
	const sections = splitByHeaders(markdown);
	if (sections.length === 0) return [];

	const sized = sections.flatMap(splitOversized);

	return sized.map((s) => ({
		content: s.content,
		source,
		headerPath: s.headerPath || source,
	}));
}
