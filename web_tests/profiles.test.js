// Run with: node --test web_tests/
// Loads the browser script in a sandbox with lightweight stub elements to test
// saved profile state management, rename behavior, and toolbar button states.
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

function makeElement(id) {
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
		}
	};
}

function createSandbox() {
	const elements = new Map([
		['profile-select', makeElement('profile-select')],
		['btn-save-profile', makeElement('btn-save-profile')],
		['btn-discard-profile', makeElement('btn-discard-profile')],
		['btn-rename-profile', makeElement('btn-rename-profile')],
		['btn-delete-profile', makeElement('btn-delete-profile')],
		['btn-export-profiles', makeElement('btn-export-profiles')]
	]);
	const storage = new Map();
	const sandbox = {
		console,
		URL,
		setTimeout,
		clearTimeout,
		AbortController,
		window: {},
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
		__elements: elements
	};
	vm.createContext(sandbox);
	vm.runInContext(source, sandbox, { filename: 'app.js' });
	return sandbox;
}

test('getActiveProfile resolves both prof_* and arbitrary imported IDs', () => {
	const sb = createSandbox();
	const result = JSON.parse(vm.runInContext(`(() => {
		state.profiles = [
			{ id: 'prof_1', name: 'Standard' },
			{ id: 'imported_custom_42', name: 'Imported' }
		];
		state.activeProfileId = 'imported_custom_42';
		const a = getActiveProfile();
		state.activeProfileId = 'prof_1';
		const b = getActiveProfile();
		state.activeProfileId = '';
		const c = getActiveProfile();
		return JSON.stringify({ a, b, c });
	})()`, sb));
	assert.equal(result.a.id, 'imported_custom_42');
	assert.equal(result.b.id, 'prof_1');
	assert.equal(result.c, null);
});

test('applyRenamedProfileState keeps a clean profile clean', () => {
	const sb = createSandbox();
	const result = JSON.parse(vm.runInContext(`(() => {
		const seed = {
			id: 'imported_1',
			name: 'Old Name',
			filterJson: '{}',
			ruleTree: { id: 'root', type: 'group', combiner: 'AND', children: [] },
			updatedAt: '2026-11-25T10:00:00Z',
			serverBacked: true
		};
		state.profiles = [JSON.parse(JSON.stringify(seed))];
		state.activeProfileId = 'imported_1';
		savedProfileSnapshots.set('imported_1', JSON.stringify(seed));

		const renamed = { ...seed, name: 'New Name', updatedAt: '2026-12-02T08:00:00Z' };
		applyRenamedProfileState('imported_1', renamed);
		return JSON.stringify({
			dirty: isProfileDirty('imported_1'),
			liveName: state.profiles[0].name,
			snapshot: JSON.parse(savedProfileSnapshots.get('imported_1'))
		});
	})()`, sb));
	assert.equal(result.dirty, false);
	assert.equal(result.liveName, 'New Name');
	assert.equal(result.snapshot.name, 'New Name');
});

test('applyRenamedProfileState on a dirty profile preserves draft filters and keeps saved storage clean', () => {
	const sb = createSandbox();
	const result = JSON.parse(vm.runInContext(`(() => {
		const savedSeed = {
			id: 'prof_10',
			name: 'Before',
			filterJson: '{}',
			ruleTree: { id: 'root', type: 'group', combiner: 'AND', children: [] },
			updatedAt: '2026-11-25T10:00:00Z',
			serverBacked: true
		};
		const dirtyLive = {
			...JSON.parse(JSON.stringify(savedSeed)),
			filterJson: '{"isFavorite":{"eq":true}}',
			ruleTree: { id: 'root', type: 'group', combiner: 'AND', children: [{ id: 'r_1', type: 'rule', field: 'favorite', operator: 'true', value: true }] }
		};
		state.profiles = [dirtyLive];
		state.activeProfileId = 'prof_10';
		savedProfileSnapshots.set('prof_10', JSON.stringify(savedSeed));

		const renamedCopy = { ...savedSeed, name: 'After', updatedAt: '2026-12-02T08:00:00Z' };
		const storedBeforeDiscard = getSavedProfilesForStorage(renamedCopy);
		applyRenamedProfileState('prof_10', renamedCopy);

		const dirtyAfterRename = isProfileDirty('prof_10');
		const liveFilterAfterRename = state.profiles[0].filterJson;
		const liveNameAfterRename = state.profiles[0].name;

		replaceProfileWithSavedSnapshot('prof_10');
		return JSON.stringify({
			storedFilter: storedBeforeDiscard[0].filterJson,
			storedName: storedBeforeDiscard[0].name,
			dirtyAfterRename,
			liveFilterAfterRename,
			liveNameAfterRename,
			dirtyAfterDiscard: isProfileDirty('prof_10'),
			nameAfterDiscard: state.profiles[0].name,
			filterAfterDiscard: state.profiles[0].filterJson
		});
	})()`, sb));
	assert.equal(result.storedFilter, '{}');
	assert.equal(result.storedName, 'After');
	assert.equal(result.dirtyAfterRename, true);
	assert.equal(result.liveFilterAfterRename, '{"isFavorite":{"eq":true}}');
	assert.equal(result.liveNameAfterRename, 'After');
	assert.equal(result.dirtyAfterDiscard, false);
	assert.equal(result.nameAfterDiscard, 'After');
	assert.equal(result.filterAfterDiscard, '{}');
});

test('updateProfileActionLabels manages Rename, Delete, Discard, and Save visibility across states', () => {
	const sb = createSandbox();
	const states = JSON.parse(vm.runInContext(`(() => {
		const readButtons = () => ({
			saveHidden: document.getElementById('btn-save-profile').hidden,
			saveText: document.getElementById('btn-save-profile').innerHTML,
			discardHidden: document.getElementById('btn-discard-profile').hidden,
			renameHidden: document.getElementById('btn-rename-profile').hidden,
			deleteHidden: document.getElementById('btn-delete-profile').hidden
		});

		// 1. Custom Filter (no active profile)
		state.profiles = [];
		state.activeProfileId = '';
		updateProfileActionLabels();
		const custom = readButtons();

		// 2. Clean server-backed imported profile
		const base = { id: 'custom_imported', name: 'Travel', filterJson: '{}', serverBacked: true };
		state.profiles = [JSON.parse(JSON.stringify(base))];
		state.activeProfileId = 'custom_imported';
		savedProfileSnapshots.set('custom_imported', JSON.stringify(base));
		updateProfileActionLabels();
		const cleanSaved = readButtons();

		// 3. Dirty saved profile
		state.profiles[0].filterJson = '{"isFavorite":{"eq":true}}';
		updateProfileActionLabels();
		const dirtySaved = readButtons();

		// 4. Clean pendingSync profile
		state.profiles[0] = { ...base, pendingSync: true };
		savedProfileSnapshots.set('custom_imported', JSON.stringify(state.profiles[0]));
		updateProfileActionLabels();
		const cleanPending = readButtons();

		return JSON.stringify({ custom, cleanSaved, dirtySaved, cleanPending });
	})()`, sb));

	assert.equal(states.custom.saveHidden, false);
	assert.match(states.custom.saveText, /Save as Profile/);
	assert.equal(states.custom.discardHidden, true);
	assert.equal(states.custom.renameHidden, true);
	assert.equal(states.custom.deleteHidden, true);

	assert.equal(states.cleanSaved.saveHidden, true);
	assert.equal(states.cleanSaved.discardHidden, true);
	assert.equal(states.cleanSaved.renameHidden, false);
	assert.equal(states.cleanSaved.deleteHidden, false);

	assert.equal(states.dirtySaved.saveHidden, false);
	assert.match(states.dirtySaved.saveText, /Save Changes/);
	assert.equal(states.dirtySaved.discardHidden, false);
	assert.equal(states.dirtySaved.renameHidden, false);
	assert.equal(states.dirtySaved.deleteHidden, false);

	assert.equal(states.cleanPending.saveHidden, false);
	assert.match(states.cleanPending.saveText, /Sync to Server/);
	assert.equal(states.cleanPending.discardHidden, true);
	assert.equal(states.cleanPending.renameHidden, false);
	assert.equal(states.cleanPending.deleteHidden, false);
});

test('getProfileSnapshot and isLocalPendingProfileNewer track invertQuery changes', () => {
	const sb = createSandbox();
	const result = JSON.parse(vm.runInContext(`(() => {
		state.ruleTree = {
			id: 'root',
			type: 'group',
			combiner: 'AND',
			children: [{ id: 'r_1', type: 'rule', field: 'favorite', operator: 'true', value: true }]
		};
		state.invertQuery = true;
		const snapInv = getProfileSnapshot();

		const base = {
			id: 'prof_1',
			name: 'Favs',
			filterJson: '{"isFavorite":{"eq":true}}',
			ruleTree: state.ruleTree,
			invertQuery: false,
			updatedAt: '2026-12-01T10:00:00Z'
		};
		const invertedLocal = {
			...base,
			filterJson: snapInv.filterJson,
			invertQuery: true,
			updatedAt: '2026-12-02T10:00:00Z'
		};
		const newerWhenDiffInvert = isLocalPendingProfileNewer(invertedLocal, base);
		const sameWhenMatchingInvert = isLocalPendingProfileNewer(invertedLocal, { ...invertedLocal });

		return JSON.stringify({
			snapInv,
			newerWhenDiffInvert,
			sameWhenMatchingInvert
		});
	})()`, sb));

	assert.equal(result.snapInv.invertQuery, true);
	assert.equal(result.snapInv.filterJson, '{"isFavorite":{"eq":false}}');
	assert.equal(result.newerWhenDiffInvert, true);
	assert.equal(result.sameWhenMatchingInvert, false);
});
