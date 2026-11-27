/**
 * Sarvam AI provider for Pi.
 *
 * Sarvam serves an OpenAI-compatible Chat Completions API, so this extension
 * registers the endpoint, credentials, and model catalog and lets Pi's built-in
 * `openai-completions` implementation handle requests.
 *
 * Catalog:
 * - A bundled snapshot keeps the provider usable offline and before the first
 *   refresh.
 * - `refreshModels` overlays the live `sarvam` entry from models.dev, caches it
 *   in Pi's model store, and re-checks at most once a day (`pi update --models`
 *   bypasses the interval).
 *
 * Authentication: SARVAM_API_KEY, or `/login` -> "Sarvam AI".
 */
import type { ExtensionAPI, ProviderConfig, ProviderModelConfig } from "@earendil-works/pi-coding-agent";

const PROVIDER_ID = "sarvam";
const DEFAULT_BASE_URL = "https://api.sarvam.ai/v2";
const DEFAULT_CATALOG_URL = "https://models.dev/api.json";
const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_CONTEXT_WINDOW = 32_000;
const DEFAULT_MAX_TOKENS = 8_192;

/** Context passed to `ProviderConfig.refreshModels`, derived to avoid a second import. */
type RefreshContext = Parameters<NonNullable<ProviderConfig["refreshModels"]>>[0];
/** A model as persisted in Pi's model store. */
type PersistedModel = NonNullable<NonNullable<Parameters<RefreshContext["publish"]>[0]["persist"]>["models"]>[number];

function baseUrl(): string {
	return process.env.SARVAM_BASE_URL?.trim() || DEFAULT_BASE_URL;
}

function catalogUrl(): string {
	return process.env.SARVAM_CATALOG_URL?.trim() || DEFAULT_CATALOG_URL;
}

/**
 * Sarvam accepts `max_tokens` and rejects or ignores `max_completion_tokens`
 * for some models. It also has no `developer` role and no strict tool schemas.
 *
 * `reasoning_effort` is sent for models that declare effort levels. Set
 * SARVAM_DISABLE_REASONING_EFFORT=1 to suppress it if an endpoint rejects it.
 */
const supportsReasoningEffort = process.env.SARVAM_DISABLE_REASONING_EFFORT !== "1";

function compat() {
	return {
		supportsStore: false,
		supportsDeveloperRole: false,
		supportsStrictMode: false,
		supportsReasoningEffort,
		maxTokensField: "max_tokens",
	} as const;
}

/** Reasoning models that expose effort levels low/high/max and cannot be turned off. */
const EFFORT_LOW_HIGH_MAX = {
	off: null,
	minimal: null,
	low: "low",
	medium: null,
	high: "high",
	xhigh: null,
	max: "max",
} as const;

/** Reasoning models that expose an explicit "none" level plus low/high/max. */
const EFFORT_NONE_LOW_HIGH_MAX = {
	off: "none",
	minimal: null,
	low: "low",
	medium: null,
	high: "high",
	xhigh: null,
	max: "max",
} as const;

/** sarvam-105b uses a toggle plus low/medium/high. */
const EFFORT_LOW_MEDIUM_HIGH = {
	off: null,
	minimal: null,
	low: "low",
	medium: "medium",
	high: "high",
	xhigh: null,
	max: null,
} as const;

/**
 * Bundled snapshot of the models.dev `sarvam` entry. Used when Pi runs offline,
 * before the first refresh, or when models.dev omits the provider.
 */
const STATIC_MODELS: ProviderModelConfig[] = [
	{
		type: "chat",
		id: "sarvam-105b",
		name: "Sarvam-105B",
		reasoning: true,
		thinkingLevelMap: EFFORT_LOW_MEDIUM_HIGH,
		input: ["text"],
		cost: { input: 0.10638298, output: 0.26595745, cacheRead: 0.00265957, cacheWrite: 0 },
		contextWindow: 128000,
		maxTokens: 128000,
		compat: compat(),
	},
	{
		type: "chat",
		id: "sarvam-105b-conversations",
		name: "Sarvam-105B Conversations",
		reasoning: false,
		input: ["text"],
		cost: { input: 0.10638298, output: 0.26595745, cacheRead: 0.00265957, cacheWrite: 0 },
		contextWindow: 32000,
		maxTokens: 32000,
		compat: compat(),
	},
	{
		type: "chat",
		id: "glm5.3",
		name: "GLM-5.3",
		reasoning: true,
		thinkingLevelMap: EFFORT_LOW_HIGH_MAX,
		input: ["text"],
		cost: { input: 1.34042553, output: 4.14893617, cacheRead: 0.21276596, cacheWrite: 0 },
		contextWindow: 1048576,
		maxTokens: 131072,
		compat: compat(),
	},
	{
		type: "chat",
		id: "glm5.3-flash",
		name: "GLM-5.3-Flash",
		reasoning: true,
		thinkingLevelMap: EFFORT_LOW_HIGH_MAX,
		input: ["text", "image"],
		cost: { input: 0.14361702, output: 0.4787234, cacheRead: 0.02659574, cacheWrite: 0 },
		contextWindow: 1048576,
		maxTokens: 131072,
		compat: compat(),
	},
	{
		type: "chat",
		id: "gemma4",
		name: "Gemma 4 31B IT",
		reasoning: true,
		thinkingLevelMap: EFFORT_NONE_LOW_HIGH_MAX,
		input: ["text", "image"],
		cost: { input: 0.37234043, output: 0.95744681, cacheRead: 0.10638298, cacheWrite: 0 },
		contextWindow: 262144,
		maxTokens: 32768,
		compat: compat(),
	},
	{
		type: "chat",
		id: "deepseekv4.1-flash-1017",
		name: "DeepSeek V4.1 Flash",
		reasoning: true,
		thinkingLevelMap: EFFORT_NONE_LOW_HIGH_MAX,
		input: ["text", "image"],
		cost: { input: 0.14893617, output: 0.58510638, cacheRead: 0.00265957, cacheWrite: 0 },
		contextWindow: 1048576,
		maxTokens: 384000,
		compat: compat(),
	},
	{
		type: "chat",
		id: "deepseekv4.1-flash-1017-interactive",
		name: "DeepSeek V4.1 Flash Interactive",
		reasoning: true,
		thinkingLevelMap: EFFORT_NONE_LOW_HIGH_MAX,
		input: ["text", "image"],
		cost: { input: 0.26595745, output: 1.11702128, cacheRead: 0.00531915, cacheWrite: 0 },
		contextWindow: 1048576,
		maxTokens: 384000,
		compat: compat(),
	},
];

/** The subset of the models.dev catalog schema this provider reads. */
interface CatalogEntry {
	id?: string;
	name?: string;
	reasoning?: boolean;
	modalities?: { input?: readonly string[] };
	limit?: { context?: number; output?: number };
	cost?: { input?: number; output?: number; cache_read?: number; cache_write?: number };
	reasoning_options?: readonly { type?: string; values?: readonly string[] }[];
}

const EFFORT_LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;

function positive(value: number | undefined): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

/** Effort values the catalog declares for a model, e.g. `["low", "high", "max"]`. */
function declaredEfforts(entry: CatalogEntry): string[] {
	const efforts = new Set<string>();
	for (const option of entry.reasoning_options ?? []) {
		if (option.type !== "effort") continue;
		for (const value of option.values ?? []) efforts.add(value);
	}
	return [...efforts];
}

/**
 * Translate declared effort values into Pi thinking levels. Declared levels map
 * to themselves; undeclared levels become `null`, which marks them unsupported
 * instead of sending an effort value the model rejects. `off` maps to "none"
 * when the model declares an explicit off value, otherwise thinking cannot be
 * disabled and `off` stays unsupported.
 */
function thinkingLevelMapFor(entry: CatalogEntry): Record<string, string | null> | undefined {
	const efforts = declaredEfforts(entry);
	if (efforts.length === 0) return undefined;
	const has = (level: string) => efforts.includes(level);
	const map: Record<string, string | null> = { off: has("none") ? "none" : has("off") ? "off" : null };
	for (const level of EFFORT_LEVELS) map[level] = has(level) ? level : null;
	return map;
}

function definitionFromCatalog(entry: CatalogEntry): ProviderModelConfig | undefined {
	const id = entry.id?.trim();
	if (!id) return undefined;
	const reasoning = entry.reasoning === true;
	const contextWindow = positive(entry.limit?.context) ?? DEFAULT_CONTEXT_WINDOW;
	const maxTokens = positive(entry.limit?.output) ?? Math.min(contextWindow, DEFAULT_MAX_TOKENS);
	return {
		type: "chat",
		id,
		name: entry.name?.trim() || id,
		reasoning,
		thinkingLevelMap: thinkingLevelMapFor(entry),
		input: (entry.modalities?.input ?? []).includes("image") ? ["text", "image"] : ["text"],
		cost: {
			input: entry.cost?.input ?? 0,
			output: entry.cost?.output ?? 0,
			cacheRead: entry.cost?.cache_read ?? 0,
			cacheWrite: entry.cost?.cache_write ?? 0,
		},
		contextWindow,
		maxTokens,
		compat: compat(),
	};
}

/** Restore cached models written by an earlier refresh. */
function definitionsFromStore(stored: readonly PersistedModel[] | undefined): ProviderModelConfig[] {
	const definitions: ProviderModelConfig[] = [];
	for (const model of stored ?? []) {
		if (model.provider !== PROVIDER_ID) continue;
		// Image and classifier models of this provider, if any ever appear, are not chat definitions.
		if (!("reasoning" in model)) continue;
		definitions.push({
			type: "chat",
			id: model.id,
			name: model.name,
			reasoning: model.reasoning,
			thinkingLevelMap: model.thinkingLevelMap,
			input: model.input,
			cost: model.cost,
			contextWindow: model.contextWindow,
			maxTokens: model.maxTokens,
			// Always use the current compatibility flags so env toggles apply to cached catalogs.
			compat: compat(),
			promptCache: model.promptCache,
			samplingParams: model.samplingParams,
		});
	}
	return definitions.sort((a, b) => a.id.localeCompare(b.id));
}

/** Persisted entries are full models, so Pi's store stays a valid catalog snapshot. */
function toPersisted(models: readonly ProviderModelConfig[], endpoint: string): PersistedModel[] {
	return models.map(
		(model) =>
			({
				...model,
				type: "chat",
				provider: PROVIDER_ID,
				api: "openai-completions",
				baseUrl: endpoint,
			}) as PersistedModel,
	);
}

type CatalogFetch = { unchanged: true } | { unchanged: false; models: ProviderModelConfig[]; etag?: string };

async function fetchCatalog(context: RefreshContext): Promise<CatalogFetch> {
	const headers: Record<string, string> = {
		accept: "application/json",
		"user-agent": `pi-sarvam-provider (${PROVIDER_ID})`,
	};
	const validator = context.stored?.etag && context.stored.models.length > 0 ? context.stored.etag : undefined;
	if (validator) headers["if-none-match"] = validator;

	const response = await fetch(catalogUrl(), { headers, signal: context.signal });
	if (response.status === 304) return { unchanged: true };
	if (!response.ok) {
		throw new Error(`models.dev catalog request failed: ${response.status} ${response.statusText}`);
	}

	const payload = (await response.json()) as { sarvam?: { models?: Record<string, CatalogEntry> } };
	const models: ProviderModelConfig[] = [];
	for (const entry of Object.values(payload.sarvam?.models ?? {})) {
		const definition = definitionFromCatalog(entry);
		if (definition) models.push(definition);
	}
	models.sort((a, b) => a.id.localeCompare(b.id));
	return { unchanged: false, models, etag: response.headers.get("etag") ?? undefined };
}

function isFresh(checkedAt: number | undefined): boolean {
	return checkedAt !== undefined && Date.now() - checkedAt < REFRESH_INTERVAL_MS;
}

/**
 * Overlay the live models.dev catalog on the bundled snapshot.
 *
 * Pi calls this twice per refresh: first with `allowNetwork: false` to restore
 * the cached catalog, then with network access when the provider has credentials.
 * Failures propagate so Pi can report "could not refresh" while still showing
 * the cached models; aborts and an empty catalog keep the previous list.
 */
async function refreshModels(context: RefreshContext): Promise<ProviderModelConfig[]> {
	const cached = definitionsFromStore(context.stored?.models);
	const fallback = cached.length > 0 ? cached : STATIC_MODELS;

	if (!context.allowNetwork || context.signal.aborted) return fallback;
	if (cached.length > 0 && !context.force && isFresh(context.stored?.checkedAt)) return cached;

	let fetched: CatalogFetch;
	try {
		fetched = await fetchCatalog(context);
	} catch (error) {
		if (context.signal.aborted) return fallback;
		throw error;
	}
	if (context.signal.aborted) return fallback;

	if (fetched.unchanged) {
		if (cached.length === 0 || !context.stored) return fallback;
		// Not modified: only move the freshness window.
		await context.publish({ persist: { ...context.stored, checkedAt: Date.now() } });
		return cached;
	}

	if (fetched.models.length === 0) return fallback;

	const published = await context.publish({
		persist: {
			models: toPersisted(fetched.models, baseUrl()),
			etag: fetched.etag,
			checkedAt: Date.now(),
		},
	});
	return published ? fetched.models : fallback;
}

export default function (pi: ExtensionAPI) {
	pi.registerProvider(PROVIDER_ID, {
		name: "Sarvam AI",
		baseUrl: baseUrl(),
		api: "openai-completions",
		apiKey: "$SARVAM_API_KEY",
		models: STATIC_MODELS,
		refreshModels,
	});
}
