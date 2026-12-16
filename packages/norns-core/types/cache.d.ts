/** @param {...string} parts */
export function hash(...parts: string[]): string;
/**
 * @param {string} kind folder name
 * @param {string} key  from `hash()`
 * @returns {any | undefined}
 */
export function readCache(kind: string, key: string): any | undefined;
/** A failed write only costs the next run some time, so it is ignored. */
export function writeCache(kind: any, key: any, value: any): void;
/** Drop entries older than a month. */
export function pruneCache(kind: any): void;
/**
 * Compile Civet, or return the result of the same compile done before.
 *
 * @param {string} source
 * @param {{ filename?: string, js?: boolean }} [options] `js: false` keeps the TypeScript
 * @returns {Promise<{ code: string, map: any }>} `map.sources` holds the basename
 */
export function compileCivet(source: string, { filename, js }?: {
    filename?: string;
    js?: boolean;
}): Promise<{
    code: string;
    map: any;
}>;
