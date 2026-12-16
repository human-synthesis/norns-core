import { createHash } from 'node:crypto';
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	statSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { compile } from '@danielx/civet';

/**
 * A small content-addressed cache in `node_modules/.cache/norns/`.
 *
 * Compiling Civet is most of the time of a check, a build and a test run, and
 * the result depends only on the source, the options and the compiler version.
 * So that is the key, and there is nothing to invalidate. Deleting the folder
 * is always safe; `NORNS_CACHE=0` turns it off.
 */

const MAX_AGE = 30 * 24 * 3600 * 1000;

/** @type {string | null | undefined} */
let root;

function cacheRoot() {
	if (process.env.NORNS_CACHE === '0') return null;
	if (root !== undefined) return root;
	root = null;
	for (let dir = process.cwd(); ; dir = dirname(dir)) {
		if (existsSync(join(dir, 'node_modules'))) {
			root = join(dir, 'node_modules', '.cache', 'norns');
			break;
		}
		if (dir === dirname(dir)) break;
	}
	return root;
}

/** @param {...string} parts */
export function hash(...parts) {
	const h = createHash('sha1');
	for (const p of parts) h.update(String(p.length)).update(':').update(p);
	return h.digest('hex');
}

/**
 * @param {string} kind folder name
 * @param {string} key  from `hash()`
 * @returns {any | undefined}
 */
export function readCache(kind, key) {
	const dir = cacheRoot();
	if (!dir) return undefined;
	try {
		return JSON.parse(readFileSync(join(dir, kind, `${key}.json`), 'utf8'));
	} catch {
		return undefined;
	}
}

/** A failed write only costs the next run some time, so it is ignored. */
export function writeCache(kind, key, value) {
	const dir = cacheRoot();
	if (!dir) return;
	try {
		const file = join(dir, kind, `${key}.json`);
		if (!existsSync(dirname(file))) mkdirSync(dirname(file), { recursive: true });
		const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`;
		writeFileSync(tmp, JSON.stringify(value));
		renameSync(tmp, file);
	} catch {}
}

/** Drop entries older than a month. */
export function pruneCache(kind) {
	const dir = cacheRoot();
	if (!dir) return;
	try {
		const limit = Date.now() - MAX_AGE;
		for (const name of readdirSync(join(dir, kind))) {
			const file = join(dir, kind, name);
			if (statSync(file).mtimeMs < limit) rmSync(file, { force: true });
		}
	} catch {}
}

let civetVersion = '';

function versionOfCivet() {
	if (!civetVersion) {
		try {
			const entry = createRequire(import.meta.url).resolve('@danielx/civet');
			let dir = dirname(entry);
			while (!existsSync(join(dir, 'package.json'))) dir = dirname(dir);
			civetVersion = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;
		} catch {
			civetVersion = 'unknown';
		}
	}
	return civetVersion;
}

/**
 * Compile Civet, or return the result of the same compile done before.
 *
 * @param {string} source
 * @param {{ filename?: string, js?: boolean }} [options] `js: false` keeps the TypeScript
 * @returns {Promise<{ code: string, map: any }>} `map.sources` holds the basename
 */
export async function compileCivet(source, { filename = 'unknown', js = true } = {}) {
	const name = basename(filename);
	const key = hash(versionOfCivet(), js ? 'js' : 'ts', name, source);
	const hit = readCache('civet', key);
	if (hit) return hit;
	const out = await compile(source, { js, sourceMap: true, filename });
	const map = out.sourceMap?.json?.(name);
	const result = {
		code: out.code,
		map: map
			? { version: 3, names: map.names, sources: [name], mappings: map.mappings }
			: null
	};
	writeCache('civet', key, result);
	return result;
}
