// Run with: node --test web_tests/
// Verifies refreshMetadataAndResults() clears/reloads Immich metadata before
// running a fresh Live Assets search, handles skipped/warning/error states,
// updates #app-toast, and restores #btn-refresh-meta state.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(
	path.join(__dirname, '..', 'internal', 'server', 'static', 'app.js'),
	'utf8'
);

function makeElement(id, initial = {}) {
	const classes = new Set();
	return {
		id,
		hidden: false,
		disabled: false,
		value: '',
		innerHTML: '',
		textContent: '',
		title: '',
		options: [],
		classList: {
			add(...clsList) {
				clsList.forEach(cls => classes.add(cls));
			},
			remove(...clsList) {
				clsList.forEach(cls => classes.delete(cls));
			},
			toggle(cls, force) {
				if (force === undefined) {
					if (classes.has(cls)) classes.delete(cls);
					else classes.add(cls);
				} else if (force) {
					classes.add(cls);
				} else {
					classes.delete(cls);
				}
			},
			contains(cls) {
				return classes.has(cls);
			}
		},
		appendChild(opt) {
			this.options.push(opt);
		},
		...initial
	};
}

function createRefreshSandbox(fetchHandler) {
	const elements = new Map([
		['btn-refresh-meta', makeElement('btn-refresh-meta', { innerHTML: '<span>↻ Refresh</span>' })],
		['app-toast', makeElement('app-toast', { hidden: true })],
		['filter-json-editor', makeElement('filter-json-editor', { value: '{}' })],
		['results-count-badge', makeElement('results-count-badge')],
		['global-warning-banner', makeElement('global-warning-banner', { hidden: true })],
		['results-error', makeElement('results-error', { hidden: true })],
		['results-empty', makeElement('results-empty', { hidden: true })],
		['assets-grid', makeElement('assets-grid')],
		['load-more-wrap', makeElement('load-more-wrap', { hidden: true })],
		['request-body-viewer', makeElement('request-body-viewer')],
		['curl-viewer', makeElement('curl-viewer')]
	]);
	const storage = new Map();
	const calls = [];
	const scheduledTimers = [];
	let nextTimerId = 1;

	const sandbox = {
		console: { ...console, warn() {} },
		URL,
		setTimeout: (fn, delay) => {
			const id = nextTimerId++;
			scheduledTimers.push({ id, fn, delay, cleared: false });
			return id;
		},
		clearTimeout: (id) => {
			const t = scheduledTimers.find(item => item.id === id);
			if (t) t.cleared = true;
		},
		AbortController,
		window: {},
		fetch: async (url, init = {}) => {
			calls.push({
				url: String(url),
				method: init.method || 'GET',
				body: init.body ? JSON.parse(init.body) : null
			});
			return fetchHandler(String(url), init);
		},
		document: {
			addEventListener() {},
			getElementById(id) {
				return elements.get(id) || null;
			},
			createElement() {
				return { value: '', textContent: '' };
			}
		},
		localStorage: {
			getItem(k) { return storage.has(k) ? storage.get(k) : null; },
			setItem(k, v) { storage.set(k, String(v)); },
			removeItem(k) { storage.delete(k); }
		},
		__elements: elements,
		__calls: calls,
		__timers: scheduledTimers
	};
	vm.createContext(sandbox);
	vm.runInContext(source, sandbox, { filename: 'app.js' });
	return sandbox;
}

function emptyMetadataPayload(overrides = {}) {
	return {
		metadata: {
			people: [],
			albums: [],
			tags: [],
			countries: [],
			states: [],
			cities: [],
			cameras: [],
			makes: [],
			lenses: [],
			...overrides
		},
		warnings: []
	};
}

test('refreshMetadataAndResults reloads metadata before search, uses compiled ruleTree, and shows success toast', async () => {
	const sb = createRefreshSandbox(async (url) => {
		if (url.startsWith('/api/metadata/refresh')) {
			return {
				ok: true,
				async json() {
					return emptyMetadataPayload({
						people: [{ id: 'p1', label: 'Alice' }],
						countries: ['Japan']
					});
				}
			};
		}
		if (url === '/api/search') {
			return {
				ok: true,
				async json() {
					return {
						assets: [{ id: 'asset-1', thumbnailUrl: '/api/thumb/asset-1', filename: 'img1.jpg' }],
						total: 1,
						totalExact: true,
						countPending: false
					};
				}
			};
		}
		throw new Error(`Unexpected fetch URL: ${url}`);
	});

	vm.runInContext(`
		state.selectedUser = 'alice';
		state.ruleTree = {
			id: 'root',
			type: 'group',
			combiner: 'AND',
			children: [
				{ id: 'r1', type: 'rule', field: 'country', operator: 'in', value: ['Japan'], active: true }
			]
		};
	`, sb);

	const result = await vm.runInContext(`refreshMetadataAndResults()`, sb);

	assert.equal(result.metaResult.ok, true);
	assert.equal(result.searchResult.ok, true);
	assert.equal(result.searchResult.skipped, false);
	assert.equal(sb.__calls.length, 2);
	assert.equal(sb.__calls[0].method, 'POST');
	assert.equal(sb.__calls[0].url, '/api/metadata/refresh?user=alice');
	assert.equal(sb.__calls[1].method, 'POST');
	assert.equal(sb.__calls[1].url, '/api/search');
	assert.equal(sb.__calls[1].body.filterJson, '{"country":{"in":["Japan"]}}');
	assert.equal(sb.__calls[1].body.user, 'alice');

	const toast = sb.__elements.get('app-toast');
	assert.equal(toast.hidden, false);
	assert.equal(toast.textContent, 'Refreshed metadata & search results');
	assert.equal(toast.classList.contains('app-toast--success'), true);
	assert.equal(toast.classList.contains('is-visible'), true);

	const btn = sb.__elements.get('btn-refresh-meta');
	assert.equal(btn.disabled, false);
	assert.equal(btn.innerHTML, '<span>↻ Refresh</span>');
});

test('refreshMetadataAndResults skips search when smart query is empty and shows Metadata refreshed toast', async () => {
	const sb = createRefreshSandbox(async (url) => {
		if (url.startsWith('/api/metadata/refresh')) {
			return {
				ok: true,
				async json() {
					return emptyMetadataPayload();
				}
			};
		}
		throw new Error(`Unexpected fetch URL: ${url}`);
	});

	vm.runInContext(`
		state.searchMode = 'smart';
		state.smartQuery = '   ';
	`, sb);

	const result = await vm.runInContext(`refreshMetadataAndResults()`, sb);

	assert.equal(result.metaResult.ok, true);
	assert.equal(result.searchResult.ok, true);
	assert.equal(result.searchResult.skipped, true);
	assert.equal(sb.__calls.length, 1);
	assert.equal(sb.__calls[0].url, '/api/metadata/refresh');

	const toast = sb.__elements.get('app-toast');
	assert.equal(toast.hidden, false);
	assert.equal(toast.textContent, 'Metadata refreshed');
	assert.equal(toast.classList.contains('app-toast--success'), true);

	const btn = sb.__elements.get('btn-refresh-meta');
	assert.equal(btn.disabled, false);
	assert.equal(btn.innerHTML, '<span>↻ Refresh</span>');
});

test('refreshMetadataAndResults still runs search on metadata warnings and shows warning toast', async () => {
	const sb = createRefreshSandbox(async (url) => {
		if (url.startsWith('/api/metadata/refresh')) {
			return {
				ok: true,
				async json() {
					return {
						...emptyMetadataPayload(),
						warnings: ['tags (alice): timeout']
					};
				}
			};
		}
		if (url === '/api/search') {
			return {
				ok: true,
				async json() {
					return {
						assets: [{ id: 'asset-2', thumbnailUrl: '/api/thumb/asset-2', filename: 'img2.jpg' }],
						total: 1,
						totalExact: true,
						countPending: false
					};
				}
			};
		}
		throw new Error(`Unexpected fetch URL: ${url}`);
	});

	const result = await vm.runInContext(`refreshMetadataAndResults()`, sb);

	assert.equal(result.metaResult.ok, true);
	assert.deepEqual(result.metaResult.warnings, ['tags (alice): timeout']);
	assert.equal(result.searchResult.ok, true);
	assert.equal(sb.__calls.length, 2);

	const banner = sb.__elements.get('global-warning-banner');
	assert.equal(banner.hidden, false);
	assert.equal(banner.textContent, '⚠️ tags (alice): timeout');

	const toast = sb.__elements.get('app-toast');
	assert.equal(toast.hidden, false);
	assert.equal(toast.textContent, 'Refreshed metadata & results (with warnings)');
	assert.equal(toast.classList.contains('app-toast--warning'), true);
});

test('refreshMetadataAndResults shows error toast and restores button when metadata or search fails', async () => {
	const sbMetaFail = createRefreshSandbox(async (url) => {
		if (url.startsWith('/api/metadata/refresh')) {
			return {
				ok: false,
				status: 500,
				async json() {
					throw new Error('Internal Server Error');
				}
			};
		}
		if (url === '/api/search') {
			return {
				ok: true,
				async json() {
					return { assets: [], total: 0, totalExact: true, countPending: false };
				}
			};
		}
		throw new Error(`Unexpected fetch URL: ${url}`);
	});

	const metaFailRes = await vm.runInContext(`refreshMetadataAndResults()`, sbMetaFail);
	assert.equal(metaFailRes.metaResult.ok, false);
	assert.equal(metaFailRes.searchResult.ok, true);
	assert.equal(sbMetaFail.__calls.length, 2);

	const toast1 = sbMetaFail.__elements.get('app-toast');
	assert.equal(toast1.hidden, false);
	assert.equal(toast1.textContent, 'Refresh failed — check connection or warnings');
	assert.equal(toast1.classList.contains('app-toast--error'), true);
	assert.equal(sbMetaFail.__elements.get('btn-refresh-meta').disabled, false);
	assert.equal(sbMetaFail.__elements.get('btn-refresh-meta').innerHTML, '<span>↻ Refresh</span>');

	const sbSearchFail = createRefreshSandbox(async (url) => {
		if (url.startsWith('/api/metadata/refresh')) {
			return {
				ok: true,
				async json() {
					return emptyMetadataPayload();
				}
			};
		}
		if (url === '/api/search') {
			return {
				ok: true,
				async json() {
					return { error: 'upstream error' };
				}
			};
		}
		throw new Error(`Unexpected fetch URL: ${url}`);
	});

	const searchFailRes = await vm.runInContext(`refreshMetadataAndResults()`, sbSearchFail);
	assert.equal(searchFailRes.metaResult.ok, true);
	assert.equal(searchFailRes.searchResult.ok, false);
	assert.equal(sbSearchFail.__elements.get('results-error').hidden, false);
	assert.equal(sbSearchFail.__elements.get('results-error').textContent, 'upstream error');

	const toast2 = sbSearchFail.__elements.get('app-toast');
	assert.equal(toast2.hidden, false);
	assert.equal(toast2.textContent, 'Refresh failed — check connection or warnings');
	assert.equal(toast2.classList.contains('app-toast--error'), true);
	assert.equal(sbSearchFail.__elements.get('btn-refresh-meta').disabled, false);
	assert.equal(sbSearchFail.__elements.get('btn-refresh-meta').innerHTML, '<span>↻ Refresh</span>');
});
