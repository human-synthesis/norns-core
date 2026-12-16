/**
 * Clean-up of Pug output, and the source maps that go with it.
 *
 * Pug renders a whole template onto one line and quotes every attribute. Three
 * things go wrong from there: Svelte warns about `attr="{expr}"` on components,
 * each warning quotes a line thousands of characters long, and errors point at
 * `1:1010` instead of the line the user wrote.
 *
 * A Pug plugin leaves a marker with the source position in front of every tag
 * and text node. `finishTemplate` then walks the rendered markup, removes the
 * markers and, using them:
 *
 *   - turns `attr="{expr}"` into `attr={expr}` when the value is exactly one
 *     expression (mixed values such as `"/notes/{id}"` stay quoted);
 *   - starts a new line for each source line that has attributes, but only
 *     *inside* the tag, where whitespace means nothing, so pages look the same;
 *   - records a source map back to the Pug source.
 */

const OPEN = '\u0001';
const CLOSE = '\u0002';
const MARKER_RE = /\u0001([^\u0002]*)\u0002/g;
const RAW_TAGS = new Set(['script', 'style']);
const NEXT_RE = /[\u0001<{]/g;
const TOKEN_RE = /[\w$]+|[^\s\w$]/g;

/** @typedef {[genCol: number, source: number, line: number, col: number]} Segment 0-based */
/** @typedef {Segment[][]} Mappings one array per generated line */

/* === Expressions =========================================================== */

/**
 * Index of the `}` that closes the `{` at `start`, or -1. Skips strings,
 * template literals and comments.
 *
 * @param {string} str
 * @param {number} start
 */
export function findClosingBrace(str, start) {
	let depth = 0;
	for (let i = start; i < str.length; i++) {
		const c = str[i];
		if (c === '{') depth++;
		else if (c === '}') {
			if (--depth === 0) return i;
		} else if (c === '"' || c === "'") {
			i = skipString(str, i);
			if (i < 0) return -1;
		} else if (c === '`') {
			i = skipTemplate(str, i);
			if (i < 0) return -1;
		} else if (c === '/' && str[i + 1] === '*') {
			const end = str.indexOf('*/', i + 2);
			if (end < 0) return -1;
			i = end + 1;
		} else if (c === '/' && startsRegex(str, i, start)) {
			const end = skipRegex(str, i);
			if (end > 0) i = end;
		}
	}
	return -1;
}

function skipString(str, i) {
	const q = str[i];
	for (let j = i + 1; j < str.length; j++) {
		if (str[j] === '\\') j++;
		else if (str[j] === q) return j;
	}
	return -1;
}

function skipTemplate(str, i) {
	for (let j = i + 1; j < str.length; j++) {
		if (str[j] === '\\') j++;
		else if (str[j] === '`') return j;
		else if (str[j] === '$' && str[j + 1] === '{') {
			j = findClosingBrace(str, j + 1);
			if (j < 0) return -1;
		}
	}
	return -1;
}

/** A `/` is a regex when nothing that could be divided comes before it. */
function startsRegex(str, i, from) {
	let j = i - 1;
	if (j === from) return false; // `{/if}`
	while (j > from && /\s/.test(str[j])) j--;
	return /[({[,;=:?!&|+\-*%<>~^]/.test(str[j]) && str[i + 1] !== '/';
}

function skipRegex(str, i) {
	let inClass = false;
	for (let j = i + 1; j < str.length && str[j] !== '\n'; j++) {
		if (str[j] === '\\') j++;
		else if (str[j] === '[') inClass = true;
		else if (str[j] === ']') inClass = false;
		else if (str[j] === '/' && !inClass) return j;
	}
	return -1;
}

/* === Pug plugin ============================================================ */

/** Lines svelte-preprocess puts in front of the template (its mixins). */
let preludeLines = 0;

export function pugPreludeLines() {
	return preludeLines;
}

function marker(node, attrs) {
	const at = {};
	for (const a of attrs ?? []) {
		if (!(a.name in at)) at[a.name] = [a.line - preludeLines, a.column ?? 1];
	}
	const info = JSON.stringify([node.line - preludeLines, node.column ?? 1, at]);
	return {
		type: 'Text',
		val: OPEN + info + CLOSE,
		line: node.line,
		column: node.column,
		filename: node.filename
	};
}

/** Pug plugin: mark source positions, and give unknown mixins a real error. */
export function pugPositions() {
	return {
		preLex(src) {
			const at = src.indexOf('mixin render(expression)');
			if (at >= 0) {
				const end = src.indexOf('\n', src.indexOf('\n', at) + 1);
				preludeLines = src.slice(0, end).split('\n').length;
			}
			return src;
		},
		preCodeGen(ast) {
			const defined = new Set();
			const calls = [];
			const visit = (block) => {
				if (!block?.nodes) return;
				const out = [];
				for (const node of block.nodes) {
					const own = node.line > preludeLines;
					if (node.type === 'Mixin') {
						if (node.call) calls.push(node);
						else defined.add(node.name);
					}
					if (
						own &&
						(node.type === 'Tag' ||
							node.type === 'InterpolatedTag' ||
							(node.type === 'Mixin' && node.call) ||
							(node.type === 'Text' && /[{<]/.test(node.val)))
					) {
						out.push(marker(node, node.type === 'Tag' ? node.attrs : null));
					}
					out.push(node);
					if (node.type === 'Tag' && RAW_TAGS.has(node.name)) continue;
					if (node.type === 'Block') visit(node);
					else if (node.type !== 'BlockComment') {
						visit(node.block);
						visitBranch(node.consequent, visit);
						visitBranch(node.alternate, visit);
					}
				}
				block.nodes = out;
			};
			visit(ast);
			for (const call of calls) {
				if (defined.has(call.name) || /^#\{/.test(call.name)) continue;
				const e = new Error(
					`Pug error: unknown mixin "+${call.name}" — known: ${[...defined].map((n) => `+${n}`).join(' ')}`
				);
				throw Object.assign(e, { line: call.line, column: call.column });
			}
			return ast;
		}
	};
}

function visitBranch(node, visit) {
	if (!node) return;
	if (node.nodes) visit(node);
	else {
		// `else if` nests another Conditional
		const holder = { nodes: [node] };
		visit(holder);
	}
}

/* === Output with a map ===================================================== */

class MappedOutput {
	code = '';
	/** @type {Mappings} */
	mappings = [[]];
	col = 0;

	/** @param {string} text */
	add(text) {
		if (!text) return;
		this.code += text;
		let from = 0;
		for (let nl = text.indexOf('\n'); nl >= 0; nl = text.indexOf('\n', from)) {
			this.mappings.push([]);
			this.col = 0;
			from = nl + 1;
		}
		this.col += text.length - from;
	}

	/** Map the current position to a 0-based source position. */
	map(line, col) {
		const row = this.mappings[this.mappings.length - 1];
		if (row.length && row[row.length - 1][0] === this.col) row.pop();
		row.push([this.col, 0, Math.max(0, line), Math.max(0, col)]);
	}

	/** Add text found unchanged in the source at a 0-based position. */
	addAligned(text, line, col) {
		let last = 0;
		const first = text.split('\n', 1)[0];
		for (const m of first.matchAll(TOKEN_RE)) {
			this.add(text.slice(last, m.index));
			this.map(line, col + m.index);
			last = m.index;
		}
		this.add(text.slice(last));
	}
}

/** @param {string} text */
function strip(text) {
	return text.includes(OPEN) ? text.replace(MARKER_RE, '') : text;
}

/**
 * @param {string} rendered Pug output with markers
 * @param {string} source   the Pug source it came from
 * @param {number} [offset] 0-based line of `source` in its file
 * @param {MappedOutput} [out]
 */
export function finishTemplate(rendered, source, offset = 0, out = new MappedOutput()) {
	const lines = source.split('\n');
	/** @type {[number, number, Record<string, [number, number]>] | null} */
	let pos = null;
	/** Marker not used yet, so the next tag or expression may start a line. */
	let fresh = false;
	let lastLine = -1;
	let i = 0;

	const breakFor = (line) => {
		const wanted = line !== lastLine;
		lastLine = line;
		return wanted;
	};

	/** Expression text, mapped token by token when the source line has it. */
	const addExpression = (text, at) => {
		if (!at) return out.add(text);
		const head = text.split('\n', 1)[0].trim();
		const lead = text.indexOf(head);
		const line = lines[at[0] - 1] ?? '';
		let found = head ? line.indexOf(head, Math.max(0, at[1] - 1)) : -1;
		if (found < 0 && head) found = line.indexOf(head);
		if (found < 0) {
			out.map(at[0] - 1 + offset, at[1] - 1);
			return out.add(text);
		}
		out.add(text.slice(0, lead));
		out.addAligned(text.slice(lead), at[0] - 1 + offset, found);
	};

	const addTag = () => {
		const name = /^<[^\s/>\u0001]+/.exec(rendered.slice(i, i + 200))?.[0] ?? '<';
		const at = fresh ? pos : null;
		fresh = false;
		if (at) out.map(at[0] - 1 + offset, at[1] - 1);
		out.add(name);
		i += name.length;
		if (at && rendered[i] === ' ' && breakFor(at[0])) {
			out.add('\n');
			i++;
		}

		while (i < rendered.length) {
			const c = rendered[i];
			if (c === '>') {
				out.add(c);
				i++;
				return name.slice(1).toLowerCase();
			}
			if (c === OPEN) {
				i = rendered.indexOf(CLOSE, i) + 1;
				continue;
			}
			if (/[\s/]/.test(c)) {
				out.add(c);
				i++;
				continue;
			}
			if (c === '{') {
				// {...spread}, {shorthand}, {@attach …}
				const end = findClosingBrace(rendered, i);
				if (end < 0) return '';
				const text = rendered.slice(i, end + 1);
				addExpression(text, at?.[2][text] ?? at);
				i = end + 1;
				continue;
			}
			const attr = /^[^\s=>\u0001]+/.exec(rendered.slice(i, i + 400))?.[0];
			if (!attr) {
				out.add(c);
				i++;
				continue;
			}
			const attrAt = at?.[2][attr] ?? at;
			if (attrAt) {
				if (at?.[2][attr] && attrAt[0] > lastLine && breakFor(attrAt[0])) out.add('\n');
				out.map(attrAt[0] - 1 + offset, attrAt[1] - 1);
			}
			out.add(attr);
			i += attr.length;
			if (rendered[i] !== '=') continue;
			out.add('=');
			i++;
			const quote = rendered[i];
			if (quote !== '"' && quote !== "'") continue;

			if (rendered[i + 1] === '{') {
				const end = findClosingBrace(rendered, i + 1);
				if (end > 0 && rendered[end + 1] === quote) {
					addExpression(rendered.slice(i + 1, end + 1), attrAt);
					i = end + 2;
					continue;
				}
			}
			let j = i + 1;
			while (j < rendered.length && rendered[j] !== quote) {
				if (rendered[j] === '{') {
					const end = findClosingBrace(rendered, j);
					if (end > 0) j = end;
				}
				j++;
			}
			addExpression(rendered.slice(i, j + 1), attrAt);
			i = j + 1;
		}
		return '';
	};

	while (i < rendered.length) {
		const c = rendered[i];
		if (c === OPEN) {
			const end = rendered.indexOf(CLOSE, i);
			pos = JSON.parse(rendered.slice(i + 1, end));
			fresh = true;
			i = end + 1;
		} else if (rendered.startsWith('<!--', i)) {
			let end = rendered.indexOf('-->', i);
			end = end < 0 ? rendered.length : end + 3;
			out.add(strip(rendered.slice(i, end)));
			i = end;
		} else if (c === '<' && /[a-zA-Z]/.test(rendered[i + 1] ?? '')) {
			const tag = addTag();
			if (RAW_TAGS.has(tag)) {
				let end = rendered.toLowerCase().indexOf(`</${tag}`, i);
				if (end < 0) end = rendered.length;
				out.add(strip(rendered.slice(i, end)));
				i = end;
			}
		} else if (c === '{') {
			const end = findClosingBrace(rendered, i);
			const at = pos;
			if (at) out.map(at[0] - 1 + offset, at[1] - 1);
			if (end < 0) {
				out.add(c);
				i++;
				continue;
			}
			const text = strip(rendered.slice(i, end + 1));
			// `{#if `, `{:else if `, `{@html `: the keyword stays with the brace.
			const head = /^\{(?:[#:@][a-z]+(?:\s+if)?\s+|(?![#:@/]))/.exec(text)?.[0];
			if (head) {
				out.add(head);
				addExpression(text.slice(head.length, -1), at);
				out.add('}');
			} else out.add(text);
			fresh = false;
			i = end + 1;
		} else {
			NEXT_RE.lastIndex = i + 1;
			const end = NEXT_RE.exec(rendered)?.index ?? rendered.length;
			out.add(rendered.slice(i, end));
			i = end;
		}
	}
	return out;
}

/**
 * Put the finished template back where `<template lang="pug">` was.
 *
 * @param {string} content  markup handed to svelte-preprocess
 * @param {string} rendered what it returned
 * @param {string} file     basename, as Svelte expects in `sources`
 */
export function finishMarkup(content, rendered, file) {
	const m = /<template\b[^>]*>([\s\S]*?)<\/template>/i.exec(content);
	if (!m) return null;
	const before = content.slice(0, m.index);
	const after = content.slice(m.index + m[0].length);
	if (!rendered.startsWith(before) || !rendered.endsWith(after)) return null;

	const out = new MappedOutput();
	addLines(out, before, 0, 0);
	const start = before.length + m[0].indexOf('>') + 1;
	const body = rendered.slice(before.length, rendered.length - after.length);
	finishTemplate(body, m[1], content.slice(0, start).split('\n').length - 1, out);
	const head = content.slice(0, m.index + m[0].length).split('\n');
	addLines(out, after, head.length - 1, head[head.length - 1].length);
	return { code: out.code, map: toMap(out.mappings, file) };
}

function addLines(out, text, line, col) {
	text.split('\n').forEach((t, k) => {
		if (k) out.add('\n');
		out.addAligned(t, line + k, k ? 0 : col);
	});
}

export function toMap(mappings, file) {
	return { version: 3, names: [], sources: [file], mappings };
}

/* === Maps for rewritten source lines ======================================= */

/** Where the text at `at` continues in `original`; longer matches first. */
function findNear(original, text, at, length, cursor) {
	for (const n of [8, 4, length]) {
		if (n < length || n < 2) continue;
		const found = original.indexOf(text.slice(at, at + n), cursor);
		if (found >= 0) return found;
	}
	return -1;
}

/**
 * Map one rewritten line to the line it came from: equal start, equal end,
 * and in between every word that still appears in order.
 *
 * @param {string} text     rewritten line
 * @param {string} original
 * @param {number} line     0-based source line
 * @returns {Segment[]}
 */
export function alignLine(text, original, line) {
	const shift = original.length - original.trimStart().length - (text.length - text.trimStart().length);
	let pre = text.length - text.trimStart().length;
	while (pre < text.length && text[pre] === original[pre + shift]) pre++;
	let post = 0;
	while (
		post < text.length - pre &&
		post < original.length - pre - shift &&
		text[text.length - 1 - post] === original[original.length - 1 - post]
	)
		post++;

	/** @type {Segment[]} */
	const out = [];
	let cursor = pre + shift;
	for (const m of text.matchAll(TOKEN_RE)) {
		let col;
		if (m.index < pre) col = m.index + shift;
		else if (m.index >= text.length - post) col = m.index + original.length - text.length;
		else {
			const found = findNear(original, text, m.index, m[0].length, cursor);
			if (found < 0) {
				if (out.length) continue;
				col = original.length - original.trimStart().length;
			} else {
				col = found;
				cursor = found + m[0].length;
			}
		}
		out.push([m.index, 0, line, col]);
	}
	return out;
}
