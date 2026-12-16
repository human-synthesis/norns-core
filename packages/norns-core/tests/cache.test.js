import { describe, expect, test } from 'bun:test';
import { compileCivet, hash, readCache, writeCache } from '../src/cache.js';

describe('compile cache', () => {
	test('the key separates its parts', () => {
		expect(hash('ab', 'c')).not.toBe(hash('a', 'bc'));
		expect(hash('a')).toBe(hash('a'));
	});

	test('a second compile returns the same code and map', async () => {
		const source = `x := ${Math.random()}\nexport y := x + 1\n`;
		const first = await compileCivet(source, { filename: '/p/a.c', js: true });
		const second = await compileCivet(source, { filename: '/p/a.c', js: true });
		expect(second).toEqual(first);
		expect(first.code).toContain('export const y');
	});

	test('types are kept or removed, never mixed up', async () => {
		const source = `export id := (n: number): number => n + ${Math.random()}\n`;
		const ts = await compileCivet(source, { filename: '/p/a.c', js: false });
		const js = await compileCivet(source, { filename: '/p/a.c', js: true });
		expect(ts.code).toContain(': number');
		expect(js.code).not.toContain(': number');
	});

	test('a compile error is thrown every time, not cached', async () => {
		for (let i = 0; i < 2; i++) {
			await expect(compileCivet('x := (', { filename: '/p/a.c', js: true })).rejects.toThrow();
		}
	});

	test('values round-trip', () => {
		const key = hash('cache-test', String(Math.random()));
		expect(readCache('test', key)).toBeFalsy();
		writeCache('test', key, { a: [1] });
		expect(readCache('test', key)).toEqual({ a: [1] });
	});
});
