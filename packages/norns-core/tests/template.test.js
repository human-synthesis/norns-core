/**
 * What Pug renders is cleaned up before Svelte sees it: single expressions
 * lose their quotes, tags keep their own lines, and positions map back to the
 * source the user wrote.
 */
import { describe, expect, test } from 'bun:test';
import { SourceMap } from 'node:module';
import { compile, preprocess } from 'svelte/compiler';
import { nornsPreprocess } from '../src/preprocess.js';
import { findClosingBrace } from '../src/template.js';

const run = (lines, filename = 'T.n') =>
	preprocess(lines.join('\n'), nornsPreprocess(), { filename });

async function failing(lines) {
	try {
		await run(lines);
	} catch (e) {
		return e;
	}
	throw new Error('expected preprocess to throw');
}

/** Source [line, column], 1-based, of the first `text` in the output. */
function sourceOf({ code, map }, text) {
	const at = code.indexOf(text);
	expect(at).toBeGreaterThanOrEqual(0);
	const before = code.slice(0, at).split('\n');
	const entry = new SourceMap(JSON.parse(map.toString())).findEntry(
		before.length - 1,
		before[before.length - 1].length
	);
	return [entry.originalLine + 1, entry.originalColumn + 1];
}

describe('attributes', () => {
	test('a single expression is passed without quotes', async () => {
		const { code } = await run([`Btn(size!="{n}" on!="{() => go('a', { b: 1 })}" class!="{ {a: x} }")`]);
		expect(code).toContain('size={n}');
		expect(code).toContain("on={() => go('a', { b: 1 })}");
		expect(code).toContain('class={ {a: x} }');
	});

	test('mixed and plain values keep their quotes', async () => {
		const { code } = await run([`a(href!="/notes/{id}" title!="{a}{b}" rel="x" data-x!="{a} ") go`]);
		expect(code).toContain('href="/notes/{id}"');
		expect(code).toContain('title="{a}{b}"');
		expect(code).toContain('rel="x"');
		expect(code).toContain('data-x="{a} "');
	});

	test('components no longer trigger attribute_quoted', async () => {
		const { code } = await run(['+if("ok")', '\tBtn(n!="{1}" b!="{false}" o!="{o}")', '+else', '\tBtn(n!="{2}")', '', '<script>', '\timport Btn from "./Btn.n"', '\tok := true', '\to := {}', '</script>']);
		expect(compile(code, { generate: 'client' }).warnings.filter((w) => w.code === 'attribute_quoted')).toEqual([]);
	});

	test('spreads and attachments survive', async () => {
		const { code } = await run(['input({...rest} disabled)']);
		expect(code).toContain('{...rest}');
		expect(code).toContain('disabled');
	});
});

describe('lines', () => {
	test('tags start lines without adding text between them', async () => {
		const { code } = await run(['p', '\tspan(class="a") one', '\tb(class="b") two']);
		expect(code).toContain('<p><span\nclass="a">one</span><b\nclass="b">two</b></p>');
	});

	test('raw blocks and preformatted text are untouched', async () => {
		const { code } = await run(['pre', '\t| a {x}', '\t|   b < c', 'textarea', '\t| t']);
		expect(code).toContain('<pre>a {x}\n  b < c</pre><textarea>t</textarea>');
	});
});

describe('positions', () => {
	const SRC = ['<script>', '\tn := 1', '</script>', '', 'section', "\t+if('n > 0')", '\t\tp.text-sm.hover:underline(title!="{first}")', '\t\t\t| Hi {second}', '\t+else', '\t\tBtn(', '\t\t\tkind="x"', '\t\t\tonclick!="{third}"', '\t\t)', "\t+each('rows as row')", '\t\tli {row.id}'];

	test('expressions map to their own line and column', async () => {
		const out = await run(SRC);
		expect(sourceOf(out, 'first')).toEqual([7, 38]);
		expect(sourceOf(out, 'second')).toEqual([8, 10]);
		expect(sourceOf(out, 'third')).toEqual([12, 15]);
		expect(sourceOf(out, 'rows as')).toEqual([14, 9]);
		expect(sourceOf(out, 'row.id')).toEqual([15, 7]);
		expect(sourceOf(out, 'n > 0')).toEqual([6, 7]);
	});

	test('the script maps too, although the template moved in front of it', async () => {
		const out = await preprocess(SRC.join('\n'), nornsPreprocess(), { filename: '/app/src/T.n' });
		expect(sourceOf(out, 'n = 1')).toEqual([2, 2]);
		expect(JSON.parse(out.map.toString()).sources).toEqual(['T.n']);
	});

	test('an unknown mixin is an error with its line', async () => {
		const e = await failing(['p hi', '', 'div', '\t+foreach("a")', '\t\tp x', '', '<script>', '\tn := 1', '</script>']);
		expect(e.line).toBe(4);
		expect(e.message).toContain('unknown mixin "+foreach"');
		expect(e.message).toContain('+each');
	});

	test('mixins defined in the template are known', async () => {
		const { code } = await run(['mixin tag(x)', '\tb= x', '+tag("hi")']);
		expect(code).toContain('<b>hi</b>');
	});
});

describe('findClosingBrace', () => {
	test('skips strings, templates, comments and regular expressions', () => {
		for (const s of ["{'}'}", '{`a${"}"}`}', '{/* } */ 1}', '{a.replace(/[}/]/g, "")}', '{a / b / c}', '{/if}']) {
			expect(findClosingBrace(`${s} tail}`, 0)).toBe(s.length - 1);
		}
		expect(findClosingBrace('{a', 0)).toBe(-1);
	});
});

test('TypeScript scripts compile with the installed TypeScript version', async () => {
	const src = '<script lang="ts">let n: number = 1;</script><p>{n}</p>';
	const { code } = await preprocess(src, nornsPreprocess(), { filename: 'T.svelte' });
	expect(code).toContain('let n = 1;');
});
