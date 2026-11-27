import assert from "node:assert/strict";
import { test } from "node:test";

// The extension reads these at import time, so pin them before loading it.
delete process.env.SARVAM_BASE_URL;
delete process.env.SARVAM_CATALOG_URL;
delete process.env.SARVAM_DISABLE_REASONING_EFFORT;

const { default: factory } = await import("../extensions/sarvam.ts");

interface FakeCatalog {
	sarvam?: { models?: Record<string, unknown> };
}

const CATALOG: FakeCatalog = {
	sarvam: {
		models: {
			"glm5.3": {
				id: "glm5.3",
				name: "GLM-5.3",
				reasoning: true,
				modalities: { input: ["text"] },
				limit: { context: 1_048_576, output: 131_072 },
				cost: { input: 1.34, output: 4.14, cache_read: 0.21 },
				reasoning_options: [{ type: "effort", values: ["low", "high", "max"] }],
			},
			"new-vision-model": {
				id: "new-vision-model",
				name: "New Vision Model",
				reasoning: true,
				modalities: { input: ["text", "image"] },
				limit: { context: 200_000, output: 32_000 },
				cost: { input: 0.5, output: 1.5 },
				reasoning_options: [
					{ type: "toggle" },
					{ type: "effort", values: ["none", "low", "high"] },
				],
			},
		},
	},
};

type ProviderConfigShape = {
	baseUrl: string;
	api: string;
	apiKey: string;
	name: string;
	models: any[];
	refreshModels?: (context: any) => Promise<any[]>;
};

function providerConfig(): ProviderConfigShape {
	let captured: ProviderConfigShape | undefined;
	factory({ registerProvider: (_id: string, config: ProviderConfigShape) => (captured = config) } as never);
	assert.ok(captured, "extension registered a provider");
	return captured;
}

const config = providerConfig();
const refreshModels = config.refreshModels;
assert.ok(refreshModels, "extension exposes refreshModels");

type FetchCall = { url: string; headers: Record<string, string> };

function stubFetch(respond: () => Response): FetchCall[] {
	const calls: FetchCall[] = [];
	globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
		calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> });
		return respond();
	}) as typeof fetch;
	return calls;
}

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
	return new Response(JSON.stringify(body), {
		status: 200,
		headers: { "content-type": "application/json", ...(init.headers ?? {}) },
		...init,
	});
}

function makeContext(overrides: Record<string, unknown> = {}) {
	const persisted: any[] = [];
	const context = {
		allowNetwork: true,
		force: undefined as boolean | undefined,
		signal: new AbortController().signal,
		stored: undefined as any,
		publish: async (publication: { persist?: unknown; update?: () => void }) => {
			if (publication.persist !== undefined) persisted.push(publication.persist);
			publication.update?.();
			return true;
		},
		...overrides,
	};
	return { context, persisted };
}

function storedEntry(models: any[], checkedAt: number, etag?: string) {
	return { models, checkedAt, etag };
}

test("registers the Sarvam endpoint with the bundled catalog", () => {
	assert.equal(config.baseUrl, "https://api.sarvam.ai/v2");
	assert.equal(config.api, "openai-completions");
	assert.equal(config.apiKey, "$SARVAM_API_KEY");
	assert.equal(config.name, "Sarvam AI");
	assert.equal(config.models.length, 7);
	for (const model of config.models) {
		assert.equal(model.compat.maxTokensField, "max_tokens");
		assert.equal(model.compat.supportsDeveloperRole, false);
		assert.equal(model.type, "chat");
	}
});

test("offline restore keeps cached models and skips the network", async () => {
	const calls = stubFetch(() => jsonResponse(CATALOG));
	const cached = [{ id: "cached-model", name: "Cached", reasoning: false, input: ["text"] }];
	const { context } = makeContext({
		allowNetwork: false,
		stored: { ...storedEntry(cached as any[], Date.now()), models: [{ ...cached[0], provider: "sarvam", api: "openai-completions" }] },
	});

	const models = await refreshModels(context);

	assert.equal(calls.length, 0);
	assert.deepEqual(
		models.map((model) => model.id),
		["cached-model"],
	);
});

test("offline without a cached catalog falls back to the bundled snapshot", async () => {
	const calls = stubFetch(() => jsonResponse(CATALOG));
	const { context } = makeContext({ allowNetwork: false });

	const models = await refreshModels(context);

	assert.equal(calls.length, 0);
	assert.equal(models.length, 7);
});

test("fetches models.dev, maps capabilities, and persists the catalog", async () => {
	const calls = stubFetch(() => jsonResponse(CATALOG, { headers: { etag: '"v1"' } }));
	const { context, persisted } = makeContext({ force: true });

	const models = await refreshModels(context);

	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, "https://models.dev/api.json");
	assert.deepEqual(
		models.map((model) => model.id),
		["glm5.3", "new-vision-model"],
	);

	const glm = models.find((model) => model.id === "glm5.3");
	assert.deepEqual(glm.input, ["text"]);
	assert.equal(glm.contextWindow, 1_048_576);
	assert.equal(glm.maxTokens, 131_072);
	assert.deepEqual(glm.cost, { input: 1.34, output: 4.14, cacheRead: 0.21, cacheWrite: 0 });
	// Declared levels map through; undeclared ones are marked unsupported; no "none" means off is unavailable.
	assert.deepEqual(glm.thinkingLevelMap, {
		off: null,
		minimal: null,
		low: "low",
		medium: null,
		high: "high",
		xhigh: null,
		max: "max",
	});

	const vision = models.find((model) => model.id === "new-vision-model");
	assert.deepEqual(vision.input, ["text", "image"]);
	assert.equal(vision.thinkingLevelMap.off, "none");
	assert.equal(vision.thinkingLevelMap.max, null);
	assert.equal(vision.cost.cacheRead, 0);
	assert.equal(vision.compat.maxTokensField, "max_tokens");

	assert.equal(persisted.length, 1);
	assert.equal(persisted[0].etag, '"v1"');
	assert.ok(Date.now() - persisted[0].checkedAt < 10_000);
	for (const model of persisted[0].models) {
		assert.equal(model.provider, "sarvam");
		assert.equal(model.api, "openai-completions");
		assert.equal(model.baseUrl, "https://api.sarvam.ai/v2");
	}
});

test("a fresh cached catalog is reused without a request", async () => {
	const calls = stubFetch(() => jsonResponse(CATALOG));
	const persistedModels = CATALOG.sarvam!.models as Record<string, any>;
	const stored = storedEntry(
		[
			{ ...persistedModels["glm5.3"], provider: "sarvam", api: "openai-completions", baseUrl: config.baseUrl },
		],
		Date.now(),
	);
	const { context, persisted } = makeContext({ stored });

	const models = await refreshModels(context);

	assert.equal(calls.length, 0);
	assert.equal(persisted.length, 0);
	assert.deepEqual(
		models.map((model) => model.id),
		["glm5.3"],
	);
});

test("a forced refresh ignores the freshness window and revalidates with the stored etag", async () => {
	const calls = stubFetch(() => jsonResponse(CATALOG, { headers: { etag: '"v2"' } }));
	const cached = { id: "glm5.3", name: "GLM-5.3", reasoning: true, input: ["text"], provider: "sarvam" };
	const stored = storedEntry([cached], Date.now(), '"v1"');
	const { context } = makeContext({ stored, force: true });

	await refreshModels(context);

	assert.equal(calls.length, 1);
	assert.equal(calls[0].headers["if-none-match"], '"v1"');
});

test("Not Modified keeps the cached models and only moves the freshness window", async () => {
	const calls = stubFetch(() => new Response(null, { status: 304 }));
	const cached = { id: "glm5.3", name: "GLM-5.3", reasoning: true, input: ["text"], provider: "sarvam" };
	const oldCheckedAt = Date.now() - 48 * 60 * 60 * 1000;
	const stored = storedEntry([cached], oldCheckedAt, '"v1"');
	const { context, persisted } = makeContext({ stored, force: true });

	const models = await refreshModels(context);

	assert.equal(calls.length, 1);
	assert.deepEqual(
		models.map((model) => model.id),
		["glm5.3"],
	);
	assert.equal(persisted.length, 1);
	assert.equal(persisted[0].etag, '"v1"');
	assert.ok(persisted[0].checkedAt > oldCheckedAt);
	assert.equal(persisted[0].models.length, 1);
});

test("a catalog without the provider keeps the bundled snapshot and persists nothing", async () => {
	stubFetch(() => jsonResponse({}));
	const { context, persisted } = makeContext({ force: true });

	const models = await refreshModels(context);

	assert.equal(models.length, 7);
	assert.equal(persisted.length, 0);
});

test("a failed request surfaces an error so Pi can report it", async () => {
	stubFetch(() => new Response("nope", { status: 503, statusText: "Service Unavailable" }));
	const { context } = makeContext({ force: true });

	await assert.rejects(() => refreshModels(context), /models\.dev catalog request failed: 503/);
});

test("an aborted refresh keeps the current catalog instead of throwing", async () => {
	const controller = new AbortController();
	stubFetch(() => {
		controller.abort();
		return jsonResponse(CATALOG);
	});
	const { context } = makeContext({ force: true, signal: controller.signal });

	const models = await refreshModels(context);

	assert.equal(models.length, 7);
});
