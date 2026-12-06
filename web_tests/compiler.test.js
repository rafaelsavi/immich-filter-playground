// Run with: node --test web_tests/
// Loads the browser script in a sandbox so the pure filter-compiler and
// rule-tree helpers can be tested without a DOM or any npm dependencies.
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

const sandbox = {
	console,
	URL,
	setTimeout,
	clearTimeout,
	AbortController,
	window: {},
	document: { addEventListener() {} },
	localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} }
};
vm.createContext(sandbox);
vm.runInContext(source, sandbox, { filename: 'app.js' });

// Values cross the vm realm boundary as JSON so deepStrictEqual compares plain objects.
function call(fnExpr, ...args) {
	sandbox.__args = JSON.parse(JSON.stringify(args));
	const out = vm.runInContext(`JSON.stringify(${fnExpr}(...__args))`, sandbox);
	return out === undefined ? undefined : JSON.parse(out);
}

const rule = (field, operator, value, extra = {}) => ({
	id: `r_${Math.random().toString(36).slice(2, 8)}`,
	type: 'rule', field, operator, value, ...extra
});
const group = (combiner, children) => ({
	id: `g_${Math.random().toString(36).slice(2, 8)}`,
	type: 'group', combiner, children
});
const compile = tree => call('compileGroupToAST', tree);
const sortPairs = branches => branches.map(b => JSON.stringify(b)).sort();

test('empty tree compiles to an empty filter', () => {
	assert.deepEqual(compile(group('AND', [])), {});
});

test('simple AND rules merge into one object', () => {
	const ast = compile(group('AND', [
		rule('people', 'all', ['p1']),
		rule('favorite', 'true', true),
		rule('country', 'in', ['Japan'])
	]));
	assert.deepEqual(ast, {
		personIds: { all: ['p1'] },
		isFavorite: { eq: true },
		country: { in: ['Japan'] }
	});
});

test('AND of two "any" lists is a cross product, not a union', () => {
	const ast = compile(group('AND', [
		rule('albums', 'any', ['a', 'b']),
		rule('albums', 'any', ['c', 'd'])
	]));
	assert.equal(ast.albumIds, undefined, 'must not collapse into one any-list');
	assert.deepEqual(sortPairs(ast.or), sortPairs([
		{ albumIds: { all: ['a', 'c'] } },
		{ albumIds: { all: ['a', 'd'] } },
		{ albumIds: { all: ['b', 'c'] } },
		{ albumIds: { all: ['b', 'd'] } }
	]));
});

test('AND of identical "any" lists stays a single condition', () => {
	const ast = compile(group('AND', [
		rule('tags', 'any', ['x', 'y']),
		rule('tags', 'any', ['y', 'x'])
	]));
	assert.deepEqual(ast, { tagIds: { any: ['x', 'y'] } });
});

test('"all" and "none" lists union under AND', () => {
	const ast = compile(group('AND', [
		rule('people', 'all', ['p1']),
		rule('people', 'all', ['p2']),
		rule('people', 'none', ['p3']),
		rule('people', 'none', ['p4'])
	]));
	assert.deepEqual(ast, { personIds: { all: ['p1', 'p2'], none: ['p3', 'p4'] } });
});

test('"in" lists intersect under AND and "notIn" lists union', () => {
	const ast = compile(group('AND', [
		rule('country', 'in', ['Japan', 'Italy']),
		rule('country', 'in', ['Italy', 'France']),
		rule('city', 'notIn', ['Rome']),
		rule('city', 'notIn', ['Milan'])
	]));
	assert.deepEqual(ast, {
		country: { in: ['Italy'] },
		city: { notIn: ['Rome', 'Milan'] }
	});
});

test('OR group compiles to branches', () => {
	const ast = compile(group('OR', [
		rule('country', 'in', ['Japan']),
		rule('favorite', 'true', true)
	]));
	assert.deepEqual(ast, { or: [{ country: { in: ['Japan'] } }, { isFavorite: { eq: true } }] });
});

test('AND with a nested OR keeps direct fields beside the or-list', () => {
	const ast = compile(group('AND', [
		rule('people', 'all', ['p1']),
		group('OR', [rule('country', 'in', ['Japan']), rule('country', 'in', ['Italy'])])
	]));
	assert.deepEqual(ast, {
		personIds: { all: ['p1'] },
		or: [{ country: { in: ['Japan'] } }, { country: { in: ['Italy'] } }]
	});
});

test('date rules emit gte/lte only for the active operator', () => {
	assert.deepEqual(
		compile(group('AND', [rule('date', 'between', '', { dateAfter: '2026-01-01', dateBefore: '2026-01-31' })])),
		{ takenAt: { gte: '2026-01-01', lte: '2026-01-31' } }
	);
	assert.deepEqual(
		compile(group('AND', [rule('date', 'before', '', { dateAfter: '2026-01-01', dateBefore: '2026-01-31' })])),
		{ takenAt: { lte: '2026-01-31' } }
	);
	assert.deepEqual(compile(group('AND', [rule('date', 'after', '')])), {});
});

test('rating zero is preserved', () => {
	assert.deepEqual(compile(group('AND', [rule('rating', 'eq', 0)])), { rating: { eq: 0 } });
});

const roundTrips = {
	'multi-field AND': {
		personIds: { all: ['p1', 'p2'] },
		isFavorite: { eq: true },
		country: { in: ['Japan'] },
		rating: { gte: 3 }
	},
	'OR of two fields': { or: [{ country: { in: ['Japan'] } }, { albumIds: { any: ['a1'] } }] },
	'fields beside OR': { personIds: { all: ['p1'] }, or: [{ city: { in: ['Rome'] } }, { city: { in: ['Paris'] } }] },
	'text patterns': { description: { like: 'beach' }, originalFileName: { startsWith: 'IMG_' } },
	'takenAt range': { takenAt: { gte: '2026-01-01', lte: '2026-02-01' } }
};
for (const [name, ast] of Object.entries(roundTrips)) {
	test(`round trip: ${name}`, () => {
		const tree = call('astToRuleGroup', ast);
		assert.deepEqual(compile(tree), ast);
	});
}

test('unknown filter fields survive a round trip as raw rules', () => {
	const ast = { libraryId: { eq: 'lib-1' }, checksum: { in: ['abc'] }, country: { in: ['Japan'] } };
	const tree = call('astToRuleGroup', ast);
	const raws = tree.children.filter(c => c.field === 'raw').map(c => c.rawKey).sort();
	assert.deepEqual(raws, ['checksum', 'libraryId']);
	assert.deepEqual(compile(tree), ast);
});

test('multi-value type/visibility and unsupported operators are not truncated', () => {
	const ast = {
		type: { in: ['IMAGE', 'VIDEO'] },
		visibility: { notIn: ['hidden'] },
		rating: { gt: 2 }
	};
	assert.deepEqual(compile(call('astToRuleGroup', ast)), ast);
});

test('single-value type maps to a visual media rule', () => {
	const tree = call('astToRuleGroup', { type: { in: ['VIDEO'] } });
	assert.equal(tree.children[0].field, 'media_type');
	assert.equal(tree.children[0].operator, 'VIDEO');
});

test('groupNodesIntoSubgroup wraps the selection in an alternating-combiner group', () => {
	const a = rule('country', 'in', ['A']);
	const b = rule('country', 'in', ['B']);
	const c = rule('favorite', 'true', true);
	const tree = group('AND', [a, b, c]);
	sandbox.__tree = JSON.parse(JSON.stringify(tree));
	sandbox.__ids = [a.id, b.id];
	const out = JSON.parse(vm.runInContext(
		'(() => { const g = groupNodesIntoSubgroup(__tree, new Set(__ids)); return JSON.stringify({ g, tree: __tree }); })()',
		sandbox
	));
	assert.equal(out.g.combiner, 'OR');
	assert.deepEqual(out.g.children.map(n => n.id), [a.id, b.id]);
	assert.deepEqual(out.tree.children.map(n => n.id), [out.g.id, c.id]);
});

test('ungroupNode splices children into the parent in place', () => {
	const a = rule('country', 'in', ['A']);
	const b = rule('country', 'in', ['B']);
	const inner = group('OR', [a, b]);
	const c = rule('favorite', 'true', true);
	sandbox.__tree = JSON.parse(JSON.stringify(group('AND', [inner, c])));
	sandbox.__gid = inner.id;
	const out = JSON.parse(vm.runInContext(
		'(() => { const ok = ungroupNode(__tree, __gid); return JSON.stringify({ ok, ids: __tree.children.map(n => n.id) }); })()',
		sandbox
	));
	assert.equal(out.ok, true);
	assert.deepEqual(out.ids, [a.id, b.id, c.id]);
});

test('moveNodesToGroup refuses to move a group into itself and prunes emptied groups', () => {
	const a = rule('country', 'in', ['A']);
	const inner = group('OR', [a]);
	const target = group('OR', []);
	sandbox.__tree = JSON.parse(JSON.stringify(group('AND', [inner, target])));
	sandbox.__innerId = inner.id;
	sandbox.__aId = a.id;
	sandbox.__targetId = target.id;
	const out = JSON.parse(vm.runInContext(
		`(() => {
			const self = moveNodesToGroup(__tree, new Set([__innerId]), __innerId);
			const moved = moveNodesToGroup(__tree, new Set([__aId]), __targetId);
			return JSON.stringify({ self, moved, ids: __tree.children.map(n => n.id) });
		})()`,
		sandbox
	));
	assert.equal(out.self, false);
	assert.equal(out.moved, true);
	assert.deepEqual(out.ids, [target.id], 'emptied source group is removed');
});

test('groupNodesIntoSubgroup preserves combiner when wrapping all children of a group or emptied sources', () => {
	// 1. Wrapping all children of an OR root preserves OR
	const a = rule('country', 'in', ['A']);
	const b = rule('country', 'in', ['B']);
	sandbox.__tree = JSON.parse(JSON.stringify(group('OR', [a, b])));
	sandbox.__ids = [a.id, b.id];
	const orRoot = JSON.parse(vm.runInContext(
		'(() => { const g = groupNodesIntoSubgroup(__tree, new Set(__ids)); return JSON.stringify({ g, tree: __tree }); })()',
		sandbox
	));
	assert.equal(orRoot.g.combiner, 'OR');
	assert.deepEqual(orRoot.g.children.map(n => n.id), [a.id, b.id]);

	// 2. Wrapping all children of an AND root preserves AND
	sandbox.__tree = JSON.parse(JSON.stringify(group('AND', [a, b])));
	const andRoot = JSON.parse(vm.runInContext(
		'(() => { const g = groupNodesIntoSubgroup(__tree, new Set(__ids)); return JSON.stringify({ g, tree: __tree }); })()',
		sandbox
	));
	assert.equal(andRoot.g.combiner, 'AND');

	// 3. Wrapping all children of an OR subgroup inside an AND root preserves OR
	const c = rule('favorite', 'true', true);
	const subOr = group('OR', [a, b]);
	sandbox.__tree = JSON.parse(JSON.stringify(group('AND', [subOr, c])));
	const nestedSub = JSON.parse(vm.runInContext(
		'(() => { const g = groupNodesIntoSubgroup(__tree, new Set(__ids)); return JSON.stringify({ g, tree: __tree }); })()',
		sandbox
	));
	assert.equal(nestedSub.g.combiner, 'OR');
	assert.deepEqual(nestedSub.tree.children.map(n => n.id), [subOr.id, c.id]);
	assert.deepEqual(nestedSub.tree.children[0].children.map(n => n.id), [nestedSub.g.id]);

	// 4. Grouping items from emptied OR subgroups under an OR LCA preserves OR
	const d = rule('city', 'in', ['D']);
	const sub1 = group('OR', [a]);
	const sub2 = group('OR', [b]);
	sandbox.__tree = JSON.parse(JSON.stringify(group('OR', [sub1, sub2, d])));
	const emptiedOr = JSON.parse(vm.runInContext(
		'(() => { const g = groupNodesIntoSubgroup(__tree, new Set(__ids)); return JSON.stringify({ g, tree: __tree }); })()',
		sandbox
	));
	assert.equal(emptiedOr.g.combiner, 'OR');
	assert.deepEqual(emptiedOr.tree.children.map(n => n.id), [emptiedOr.g.id, d.id]);
});

test('ungroupNode carries sole-child combiner to parent while keeping parent combiner when siblings exist', () => {
	const a = rule('country', 'in', ['A']);
	const b = rule('country', 'in', ['B']);
	const soleOr = group('OR', [a, b]);
	sandbox.__tree = JSON.parse(JSON.stringify(group('AND', [soleOr])));
	sandbox.__gid = soleOr.id;
	const soleOut = JSON.parse(vm.runInContext(
		'(() => { const ok = ungroupNode(__tree, __gid); return JSON.stringify({ ok, tree: __tree }); })()',
		sandbox
	));
	assert.equal(soleOut.ok, true);
	assert.equal(soleOut.tree.combiner, 'OR');
	assert.deepEqual(soleOut.tree.children.map(n => n.id), [a.id, b.id]);

	// With siblings remaining, parent keeps its own combiner
	const c = rule('favorite', 'true', true);
	const sibOr = group('OR', [a, b]);
	sandbox.__tree = JSON.parse(JSON.stringify(group('AND', [sibOr, c])));
	sandbox.__gid = sibOr.id;
	const sibOut = JSON.parse(vm.runInContext(
		'(() => { const ok = ungroupNode(__tree, __gid); return JSON.stringify({ ok, tree: __tree }); })()',
		sandbox
	));
	assert.equal(sibOut.ok, true);
	assert.equal(sibOut.tree.combiner, 'AND');
	assert.deepEqual(sibOut.tree.children.map(n => n.id), [a.id, b.id, c.id]);
});

test('moveNodesToGroup preserves combiners on wrapper parents, nested wrappers, moved subgroups, and empty targets', () => {
	const a = rule('country', 'in', ['A']);
	const b = rule('country', 'in', ['B']);

	// 1. Moving all items out of sole OR subgroup to wrapper AND root carries OR to root
	const subOr = group('OR', [a, b]);
	const root1 = group('AND', [subOr]);
	sandbox.__tree = JSON.parse(JSON.stringify(root1));
	sandbox.__ids = [a.id, b.id];
	sandbox.__targetId = root1.id;
	const wrapOut = JSON.parse(vm.runInContext(
		'(() => { const ok = moveNodesToGroup(__tree, new Set(__ids), __targetId); return JSON.stringify({ ok, tree: __tree }); })()',
		sandbox
	));
	assert.equal(wrapOut.ok, true);
	assert.equal(wrapOut.tree.combiner, 'OR');
	assert.deepEqual(wrapOut.tree.children.map(n => n.id), [a.id, b.id]);

	// 2. Moving all items out of nested emptied wrapper groups walks up and carries OR
	const innerOr = group('OR', [a, b]);
	const midAnd = group('AND', [innerOr]);
	const root2 = group('AND', [midAnd]);
	sandbox.__tree = JSON.parse(JSON.stringify(root2));
	sandbox.__targetId = root2.id;
	const nestedWrapOut = JSON.parse(vm.runInContext(
		'(() => { const ok = moveNodesToGroup(__tree, new Set(__ids), __targetId); return JSON.stringify({ ok, tree: __tree }); })()',
		sandbox
	));
	assert.equal(nestedWrapOut.ok, true);
	assert.equal(nestedWrapOut.tree.combiner, 'OR');
	assert.deepEqual(nestedWrapOut.tree.children.map(n => n.id), [a.id, b.id]);

	// 3. Moving an OR subgroup into another group preserves the subgroup's own OR combiner
	const movedSub = group('OR', [a, b]);
	const srcGroup = group('AND', [movedSub]);
	const dstGroup = group('AND', [rule('favorite', 'true', true)]);
	const root3 = group('AND', [srcGroup, dstGroup]);
	sandbox.__tree = JSON.parse(JSON.stringify(root3));
	sandbox.__movedSubId = movedSub.id;
	sandbox.__dstId = dstGroup.id;
	const movedGroupOut = JSON.parse(vm.runInContext(
		'(() => { const ok = moveNodesToGroup(__tree, new Set([__movedSubId]), __dstId); return JSON.stringify({ ok, tree: __tree }); })()',
		sandbox
	));
	assert.equal(movedGroupOut.ok, true);
	assert.equal(movedGroupOut.tree.children.length, 1);
	const movedNode = movedGroupOut.tree.children[0].children.find(c => c.id === movedSub.id);
	assert.equal(movedNode.combiner, 'OR');

	// 4. Moving from an AND subgroup into an explicitly empty OR target does NOT overwrite target's OR
	const srcAnd = group('AND', [a]);
	const emptyOrTarget = group('OR', []);
	sandbox.__tree = JSON.parse(JSON.stringify(group('AND', [srcAnd, emptyOrTarget])));
	sandbox.__aId = a.id;
	sandbox.__targetId = emptyOrTarget.id;
	const emptyTargetOut = JSON.parse(vm.runInContext(
		'(() => { const ok = moveNodesToGroup(__tree, new Set([__aId]), __targetId); return JSON.stringify({ ok, tree: __tree }); })()',
		sandbox
	));
	assert.equal(emptyTargetOut.ok, true);
	assert.equal(emptyTargetOut.tree.children[0].combiner, 'OR');
});

test('new fields created_date, original_path, and file_size compile and round-trip', () => {
	const tree = group('AND', [
		rule('created_date', 'between', '', { dateAfter: '2026-03-01', dateBefore: '2026-03-15' }),
		rule('original_path', 'startsWith', '/External/2026/'),
		rule('file_size', 'gte', 10, { sizeUnit: 'MB' })
	]);
	const ast = compile(tree);
	assert.deepEqual(ast, {
		createdAt: { gte: '2026-03-01', lte: '2026-03-15' },
		originalPath: { startsWith: '/External/2026/' },
		fileSizeInBytes: { gte: 10485760 }
	});
	const decompiled = call('astToRuleGroup', ast);
	assert.deepEqual(compile(decompiled), ast);

	// Non-binary byte count preserves exact bytes in B unit
	const oddTree = call('astToRuleGroup', { fileSizeInBytes: { lte: 5000000 } });
	assert.equal(oddTree.children[0].field, 'file_size');
	assert.equal(oddTree.children[0].sizeUnit, 'B');
	assert.equal(oddTree.children[0].value, 5000000);
	assert.deepEqual(compile(oddTree), { fileSizeInBytes: { lte: 5000000 } });
});

test('nullable operators (isNull / isNotNull) compile and round-trip on string and rating fields', () => {
	const ast = {
		country: { eq: null },
		city: { ne: null },
		rating: { eq: null }
	};
	const tree = call('astToRuleGroup', ast);
	assert.equal(tree.children[0].operator, 'isNull');
	assert.equal(tree.children[1].operator, 'isNotNull');
	assert.equal(tree.children[2].operator, 'isNull');
	assert.deepEqual(compile(tree), ast);

	const ratingNotNull = { rating: { ne: null } };
	const rtTree = call('astToRuleGroup', ratingNotNull);
	assert.equal(rtTree.children[0].operator, 'isNotNull');
	assert.deepEqual(compile(rtTree), ratingNotNull);
});

test('non-null ne operator falls back to raw rule without data loss', () => {
	const ast = {
		country: { ne: 'France' },
		rating: { ne: 2 }
	};
	const tree = call('astToRuleGroup', ast);
	assert.equal(tree.children.every(c => c.field === 'raw'), true);
	assert.deepEqual(compile(tree), ast);
});

const compileInvert = tree => call('compileRuleTree', tree, { invert: true });

test('invert empty tree or inactive placeholder rules yields empty filter without contradiction', () => {
	const resEmpty = compileInvert(group('AND', []));
	assert.deepEqual(resEmpty.ast, {});
	assert.equal(resEmpty.isEmpty, true);
	assert.equal(resEmpty.isContradiction, false);

	const resPlaceholder = compileInvert(group('AND', [
		rule('people', 'all', []),
		rule('date', 'after', '')
	]));
	assert.deepEqual(resPlaceholder.ast, {});
	assert.equal(resPlaceholder.isEmpty, true);
	assert.equal(resPlaceholder.isContradiction, false);
});

test('invert booleans flips eq value', () => {
	for (const [field, apiKey] of [
		['favorite', 'isFavorite'],
		['has_people', 'hasPeople'],
		['has_albums', 'hasAlbums'],
		['has_tags', 'hasTags']
	]) {
		const resTrue = compileInvert(group('AND', [rule(field, 'true', true)]));
		assert.deepEqual(resTrue.ast, { [apiKey]: { eq: false } });
		const resFalse = compileInvert(group('AND', [rule(field, 'false', false)]));
		assert.deepEqual(resFalse.ast, { [apiKey]: { eq: true } });
	}
});

test('invert IDsFilter handles any, none, single all, and multi-id all', () => {
	assert.deepEqual(
		compileInvert(group('AND', [rule('albums', 'any', ['a1', 'a2'])])).ast,
		{ albumIds: { none: ['a1', 'a2'] } }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('tags', 'none', ['t1'])])).ast,
		{ tagIds: { any: ['t1'] } }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('people', 'all', ['p1'])])).ast,
		{ personIds: { none: ['p1'] } }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('people', 'all', ['p1', 'p2'])])).ast,
		{ or: [{ personIds: { none: ['p1'] } }, { personIds: { none: ['p2'] } }] }
	);
});

test('invert nullable string fields includes eq:null for true complement', () => {
	for (const [field, apiKey] of [
		['country', 'country'],
		['state', 'state'],
		['city', 'city'],
		['camera', 'model'],
		['make', 'make'],
		['lens', 'lensModel']
	]) {
		assert.deepEqual(
			compileInvert(group('AND', [rule(field, 'in', ['X', 'Y'])])).ast,
			{ or: [{ [apiKey]: { notIn: ['X', 'Y'] } }, { [apiKey]: { eq: null } }] }
		);
		assert.deepEqual(
			compileInvert(group('AND', [rule(field, 'eq', ['X'])])).ast,
			{ or: [{ [apiKey]: { notIn: ['X'] } }, { [apiKey]: { eq: null } }] }
		);
		assert.deepEqual(
			compileInvert(group('AND', [rule(field, 'notIn', ['X'])])).ast,
			{ or: [{ [apiKey]: { in: ['X'] } }, { [apiKey]: { eq: null } }] }
		);
		assert.deepEqual(
			compileInvert(group('AND', [rule(field, 'isNull', [])])).ast,
			{ [apiKey]: { ne: null } }
		);
		assert.deepEqual(
			compileInvert(group('AND', [rule(field, 'isNotNull', [])])).ast,
			{ [apiKey]: { eq: null } }
		);
	}
});

test('invert rating includes eq:null and preserves 0', () => {
	assert.deepEqual(
		compileInvert(group('AND', [rule('rating', 'gte', 4)])).ast,
		{ or: [{ rating: { lt: 4 } }, { rating: { eq: null } }] }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('rating', 'lte', 2)])).ast,
		{ or: [{ rating: { gt: 2 } }, { rating: { eq: null } }] }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('rating', 'eq', 0)])).ast,
		{ or: [{ rating: { ne: 0 } }, { rating: { eq: null } }] }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('rating', 'isNull', 3)])).ast,
		{ rating: { ne: null } }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('rating', 'isNotNull', 3)])).ast,
		{ rating: { eq: null } }
	);
});

test('invert dates handles after, before, between, and disjoint OR intervals', () => {
	assert.deepEqual(
		compileInvert(group('AND', [rule('date', 'after', '', { dateAfter: '2025-01-01' })])).ast,
		{ takenAt: { lt: '2025-01-01' } }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('created_date', 'before', '', { dateBefore: '2025-12-31' })])).ast,
		{ createdAt: { gt: '2025-12-31' } }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('date', 'between', '', { dateAfter: '2025-01-01', dateBefore: '2025-03-31' })])).ast,
		{ or: [{ takenAt: { lt: '2025-01-01' } }, { takenAt: { gt: '2025-03-31' } }] }
	);

	// OR of two disjoint date ranges inverted -> 3 complementary intervals
	const disjointRes = compileInvert(group('OR', [
		rule('date', 'between', '', { dateAfter: '2025-01-01', dateBefore: '2025-03-31' }),
		rule('date', 'between', '', { dateAfter: '2025-06-01', dateBefore: '2025-08-31' })
	]));
	assert.deepEqual(disjointRes.ast, {
		or: [
			{ takenAt: { lt: '2025-01-01' } },
			{ takenAt: { gt: '2025-03-31', lt: '2025-06-01' } },
			{ takenAt: { gt: '2025-08-31' } }
		]
	});
});

test('invert file_size, pattern fields, media_type, and visibility', () => {
	assert.deepEqual(
		compileInvert(group('AND', [rule('file_size', 'gte', 10, { sizeUnit: 'MB' })])).ast,
		{ fileSizeInBytes: { lt: 10485760 } }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('file_size', 'lte', 0, { sizeUnit: 'B' })])).ast,
		{ fileSizeInBytes: { gt: 0 } }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('file_size', 'eq', 5, { sizeUnit: 'KB' })])).ast,
		{ fileSizeInBytes: { ne: 5120 } }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('description', 'like', 'sunset')])).ast,
		{ description: { notLike: 'sunset' } }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('description', 'notLike', 'blur')])).ast,
		{ description: { like: 'blur' } }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('original_path', 'eq', '/Photos/test.jpg')])).ast,
		{ originalPath: { ne: '/Photos/test.jpg' } }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('filename', 'startsWith', 'IMG_')])).ast,
		{ originalFileName: { notLike: 'IMG\\_%%'.slice(0, -1) } }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('filename', 'endsWith', '.png')])).ast,
		{ originalFileName: { notLike: '%.png' } }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('media_type', 'VIDEO', 'VIDEO')])).ast,
		{ type: { notIn: ['VIDEO'] } }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('media_type', 'MOTION', 'MOTION')])).ast,
		{ isMotion: { eq: false } }
	);
	assert.deepEqual(
		compileInvert(group('AND', [rule('visibility', 'archive', 'archive')])).ast,
		{ visibility: { notIn: ['archive'] } }
	);
});

test('invert De Morgan laws, contradiction collapsing, and common-factor hoisting', () => {
	// AND(Fav=true, Country in [Japan]) -> 3 OR branches
	assert.deepEqual(
		compileInvert(group('AND', [
			rule('favorite', 'true', true),
			rule('country', 'in', ['Japan'])
		])).ast,
		{
			or: [
				{ isFavorite: { eq: false } },
				{ country: { notIn: ['Japan'] } },
				{ country: { eq: null } }
			]
		}
	);

	// OR(Country in [Japan], Country in [Italy]) -> collapses contradictions to 2 branches
	assert.deepEqual(
		compileInvert(group('OR', [
			rule('country', 'in', ['Japan']),
			rule('country', 'in', ['Italy'])
		])).ast,
		{
			or: [
				{ country: { notIn: ['Japan', 'Italy'] } },
				{ country: { eq: null } }
			]
		}
	);

	// OR(Fav=true, Rating >= 4) -> hoists common isFavorite=false beside Rating OR branches
	assert.deepEqual(
		compileInvert(group('OR', [
			rule('favorite', 'true', true),
			rule('rating', 'gte', 4)
		])).ast,
		{
			isFavorite: { eq: false },
			or: [
				{ rating: { lt: 4 } },
				{ rating: { eq: null } }
			]
		}
	);

	// Nested AND(A, OR(B, C)) -> NOT A OR (NOT B AND NOT C)
	const nested = compileInvert(group('AND', [
		rule('favorite', 'true', true),
		group('OR', [
			rule('has_tags', 'true', true),
			rule('has_albums', 'true', true)
		])
	]));
	assert.deepEqual(nested.ast, {
		or: [
			{ isFavorite: { eq: false } },
			{ hasTags: { eq: false }, hasAlbums: { eq: false } }
		]
	});

	// Nested OR(A, AND(B, C)) -> (NOT A AND NOT B) OR (NOT A AND NOT C) -> hoists NOT A
	const nested2 = compileInvert(group('OR', [
		rule('favorite', 'true', true),
		group('AND', [
			rule('has_tags', 'true', true),
			rule('has_albums', 'true', true)
		])
	]));
	assert.deepEqual(nested2.ast, {
		isFavorite: { eq: false },
		or: [
			{ hasTags: { eq: false } },
			{ hasAlbums: { eq: false } }
		]
	});
});

test('invert detects logical contradictions', () => {
	const boolContra = compileInvert(group('OR', [
		rule('favorite', 'true', true),
		rule('favorite', 'false', false)
	]));
	assert.equal(boolContra.isContradiction, true);
	assert.deepEqual(boolContra.ast, {});

	const dateContra = compileInvert(group('OR', [
		rule('date', 'before', '', { dateBefore: '2025-01-10' }),
		rule('date', 'after', '', { dateAfter: '2025-01-11' })
	]));
	assert.equal(dateContra.isContradiction, true);
	assert.deepEqual(dateContra.ast, {});
});

test('invert warns on uninvertible OCR rule and skips it while preserving siblings', () => {
	const onlyOcr = compileInvert(group('AND', [rule('ocr', 'matches', 'receipt')]));
	assert.equal(onlyOcr.isEmpty, true);
	assert.equal(onlyOcr.warnings.length, 1);
	assert.match(onlyOcr.warnings[0], /OCR Text/);

	const mixed = compileInvert(group('AND', [
		rule('ocr', 'matches', 'receipt'),
		rule('favorite', 'true', true)
	]));
	assert.deepEqual(mixed.ast, { isFavorite: { eq: false } });
	assert.equal(mixed.warnings.length, 1);
});

test('invert handles raw rules accurately', () => {
	const rawTree = call('astToRuleGroup', {
		libraryId: { eq: 'lib-1' },
		type: { in: ['IMAGE', 'VIDEO'] },
		rating: { gt: 2 }
	});
	const res = compileInvert(rawTree);
	assert.deepEqual(res.ast, {
		or: [
			{ libraryId: { ne: 'lib-1' } },
			{ type: { notIn: ['IMAGE', 'VIDEO'] } },
			{ rating: { lte: 2 } },
			{ rating: { eq: null } }
		]
	});
	assert.equal(res.warnings.length, 0);
});

test('invert ignores inactive rules alongside active rules', () => {
	const res = compileInvert(group('AND', [
		rule('country', 'in', ['Japan']),
		rule('people', 'all', [])
	]));
	assert.deepEqual(res.ast, {
		or: [
			{ country: { notIn: ['Japan'] } },
			{ country: { eq: null } }
		]
	});
});

test('getHistoryDescription reports query inversion toggles', () => {
	const tree = group('AND', [rule('favorite', 'true', true)]);
	const descOn = call('getHistoryDescription', { ruleTree: tree, invertQuery: false }, { ruleTree: tree, invertQuery: true });
	assert.equal(descOn.label, 'Inverted query');
	const descOff = call('getHistoryDescription', { ruleTree: tree, invertQuery: true }, { ruleTree: tree, invertQuery: false });
	assert.equal(descOff.label, 'Removed query inversion');
});

test('getHistoryDescription labels sole-subgroup ungroup as Ungrouped conditions and pure logic toggle as Changed filter logic', () => {
	const a = rule('country', 'in', ['A']);
	const b = rule('country', 'in', ['B']);
	const beforeUngroup = {
		id: 'root',
		type: 'group',
		combiner: 'AND',
		children: [{ id: 'g_sub', type: 'group', combiner: 'OR', children: [a, b] }]
	};
	const afterUngroup = {
		id: 'root',
		type: 'group',
		combiner: 'OR',
		children: [a, b]
	};
	const ungroupDesc = call('getHistoryDescription', { ruleTree: beforeUngroup }, { ruleTree: afterUngroup });
	assert.equal(ungroupDesc.label, 'Ungrouped conditions');

	const beforeToggle = { id: 'root', type: 'group', combiner: 'AND', children: [a, b] };
	const afterToggle = { id: 'root', type: 'group', combiner: 'OR', children: [a, b] };
	const toggleDesc = call('getHistoryDescription', { ruleTree: beforeToggle }, { ruleTree: afterToggle });
	assert.equal(toggleDesc.label, 'Changed filter logic');
	assert.equal(toggleDesc.detail, 'AND → OR');
});
