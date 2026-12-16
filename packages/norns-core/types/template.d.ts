/** @typedef {[genCol: number, source: number, line: number, col: number]} Segment 0-based */
/** @typedef {Segment[][]} Mappings one array per generated line */
/**
 * Index of the `}` that closes the `{` at `start`, or -1. Skips strings,
 * template literals and comments.
 *
 * @param {string} str
 * @param {number} start
 */
export function findClosingBrace(str: string, start: number): number;
export function pugPreludeLines(): number;
/** Pug plugin: mark source positions, and give unknown mixins a real error. */
export function pugPositions(): {
    preLex(src: any): any;
    preCodeGen(ast: any): any;
};
/**
 * @param {string} rendered Pug output with markers
 * @param {string} source   the Pug source it came from
 * @param {number} [offset] 0-based line of `source` in its file
 * @param {MappedOutput} [out]
 */
export function finishTemplate(rendered: string, source: string, offset?: number, out?: MappedOutput): MappedOutput;
/**
 * Put the finished template back where `<template lang="pug">` was.
 *
 * @param {string} content  markup handed to svelte-preprocess
 * @param {string} rendered what it returned
 * @param {string} file     basename, as Svelte expects in `sources`
 */
export function finishMarkup(content: string, rendered: string, file: string): {
    code: string;
    map: {
        version: number;
        names: any[];
        sources: any[];
        mappings: any;
    };
};
export function toMap(mappings: any, file: any): {
    version: number;
    names: any[];
    sources: any[];
    mappings: any;
};
/**
 * Map one rewritten line to the line it came from: equal start, equal end,
 * and in between every word that still appears in order.
 *
 * @param {string} text     rewritten line
 * @param {string} original
 * @param {number} line     0-based source line
 * @returns {Segment[]}
 */
export function alignLine(text: string, original: string, line: number): Segment[];
/**
 * 0-based
 */
export type Segment = [genCol: number, source: number, line: number, col: number];
/**
 * one array per generated line
 */
export type Mappings = Segment[][];
declare class MappedOutput {
    code: string;
    /** @type {Mappings} */
    mappings: Mappings;
    col: number;
    /** @param {string} text */
    add(text: string): void;
    /** Map the current position to a 0-based source position. */
    map(line: any, col: any): void;
    /** Add text found unchanged in the source at a 0-based position. */
    addAligned(text: any, line: any, col: any): void;
}
export {};
