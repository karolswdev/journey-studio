// Types for scenario.mjs, which the Studio's interface imports too.
export type ScenarioField = { key: string; label?: string; type: string; fields?: ScenarioField[]; default?: unknown; itemLabel?: string };
export type ScenarioKey = { key: string; label: string; value: unknown; raw: unknown; to: string | null; kind: string; declared: boolean; secret: boolean };
export function pointsAt(value: unknown): string | null;
export function mentions(value: unknown): string[];
export function at(values: unknown, key: string): unknown;
export function put<T>(values: T, key: string, value: unknown): T;
export function drop<T>(values: T, key: string): T;
export function merge<T>(base: T, over: unknown): T;
export function defaultsOf(fields?: readonly ScenarioField[]): Record<string, unknown>;
export function leaves(values: unknown, prefix?: string): [string, unknown][];
export function resolve(values: Record<string, unknown>, options?: { later?: (key: string) => boolean }): { values: Record<string, unknown>; links: Record<string, string>; problems: string[] };
export function keysOf(fields: readonly ScenarioField[] | undefined, values: Record<string, unknown>, resolved?: Record<string, unknown>): ScenarioKey[];
export function freeOf(fields: readonly ScenarioField[] | undefined, values: Record<string, unknown>): Record<string, unknown>;
export function assistantAnswers(options?: { key?: string; label?: string; tools?: (string | { value: string; label: string })[]; max?: number }): ScenarioField;
export function people(options?: Record<string, unknown>): ScenarioField;
export function session(options?: Record<string, unknown>): ScenarioField[];
export function notifications(options?: Record<string, unknown>): ScenarioField;
