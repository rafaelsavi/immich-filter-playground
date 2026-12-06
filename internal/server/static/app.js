// ==========================================================================
// Immich Filter Playground — Client Application
// ==========================================================================

const state = {
	immichUrl: '',
	externalUrl: '',
	accounts: [],
	accountDetails: [],
	selectedUser: '',
	searchMode: 'random',
	smartQuery: '',
	orderByField: 'localDateTime',
	orderByDirection: 'desc',
	sampleSize: 24,
	includeVideos: true,
	includeArchived: false,
	invertQuery: false,
	lastCompileContradiction: false,
	lastCompileWarnings: [],
	activeCodeTab: 'filter',
	profiles: [],
	activeProfileId: '',
	metadata: {
		people: [],
		albums: [],
		tags: [],
		countries: [],
		states: [],
		cities: [],
		cameras: [],
		makes: [],
		lenses: []
	},
	lastAssets: [],
	lastTotal: 0,
	lastTotalExact: true,
	countPending: false,
	lastRequestBodyJson: '{}',
	lightboxIndex: -1,
	defaults: {
		sampleSize: 24,
		searchMode: 'random',
		includeVideos: true,
		includeArchived: false
	},
	ruleTree: {
		id: 'root',
		type: 'group',
		combiner: 'AND',
		children: []
	}
};

let searchDebounceTimer = null;
let activeSearchController = null;
let searchSequenceId = 0;
let toastHideTimer = null;
let isRefreshingAll = false;
const PROFILE_HISTORY_LIMIT = 50;
let profileHistoryApplying = false;
const savedProfileSnapshots = new Map();
let resolveUnsavedProfilePrompt = null;
let saveProfileAsCopy = false;
const customHistory = { entries: [], index: -1 };

// ==========================================================================
// Utilities
// ==========================================================================

function generateNodeId(prefix) {
	return prefix + '_' + Math.random().toString(36).slice(2, 10);
}

function escapeHtml(str) {
	if (str === null || str === undefined) return '';
	return String(str)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function showToast(message, variant = 'success', durationMs = 2800) {
	const toast = document.getElementById('app-toast');
	if (!toast) return;

	if (toastHideTimer) {
		clearTimeout(toastHideTimer);
		toastHideTimer = null;
	}

	toast.textContent = message;
	const variants = ['app-toast--success', 'app-toast--warning', 'app-toast--error'];
	if (toast.classList && typeof toast.classList.remove === 'function' && typeof toast.classList.add === 'function') {
		toast.classList.remove(...variants);
		toast.classList.add(`app-toast--${variant}`, 'is-visible');
	} else if (toast.classList && typeof toast.classList.toggle === 'function') {
		variants.forEach(cls => toast.classList.toggle(cls, cls === `app-toast--${variant}`));
		toast.classList.toggle('is-visible', true);
	}
	toast.hidden = false;

	toastHideTimer = setTimeout(() => {
		toastHideTimer = null;
		if (toast.classList && typeof toast.classList.remove === 'function') {
			toast.classList.remove('is-visible');
		} else if (toast.classList && typeof toast.classList.toggle === 'function') {
			toast.classList.toggle('is-visible', false);
		}
		toast.hidden = true;
	}, durationMs);
}

function escapeJsString(str) {
	if (str === null || str === undefined) return '';
	return String(str)
		.replace(/\\/g, '\\\\')
		.replace(/'/g, "\\'")
		.replace(/"/g, '\\"');
}

// ==========================================================================
// Field & Operator Definitions
// ==========================================================================

const FIELD_DEFINITIONS = [
	{ value: 'people', label: '👥 People', type: 'multi-id' },
	{ value: 'albums', label: '📁 Albums', type: 'multi-id' },
	{ value: 'tags', label: '🏷️ Tags', type: 'multi-id' },
	{ value: 'country', label: '🌍 Country', type: 'multi-str' },
	{ value: 'state', label: '🗺️ State / Region', type: 'multi-str' },
	{ value: 'city', label: '🏙️ City', type: 'multi-str' },
	{ value: 'camera', label: '📷 Camera Model', type: 'multi-str' },
	{ value: 'make', label: '🏭 Camera Make', type: 'multi-str' },
	{ value: 'lens', label: '🔭 Lens Model', type: 'multi-str' },
	{ value: 'favorite', label: '⭐ Favorite', type: 'bool' },
	{ value: 'media_type', label: '🎬 Media Type', type: 'enum' },
	{ value: 'visibility', label: '👁️ Visibility', type: 'enum' },
	{ value: 'rating', label: '⭐ Rating', type: 'rating' },
	{ value: 'date', label: '📅 Date Taken', type: 'date' },
	{ value: 'created_date', label: '📥 Date Added', type: 'date' },
	{ value: 'has_people', label: '👤 Has People', type: 'bool' },
	{ value: 'has_albums', label: '📁 Has Albums', type: 'bool' },
	{ value: 'has_tags', label: '🏷️ Has Tags', type: 'bool' },
	{ value: 'description', label: '📝 Description', type: 'pattern' },
	{ value: 'filename', label: '📄 Filename', type: 'pattern' },
	{ value: 'original_path', label: '🗂️ Original Path', type: 'pattern' },
	{ value: 'file_size', label: '💾 File Size', type: 'size' },
	{ value: 'ocr', label: '🔤 OCR Text', type: 'ocr' }
];

function getDefaultOperatorForField(field) {
	switch (field) {
		case 'people':
			return 'all';
		case 'albums':
		case 'tags':
			return 'any';
		case 'country':
		case 'state':
		case 'city':
		case 'camera':
		case 'make':
		case 'lens':
			return 'in';
		case 'favorite':
		case 'has_people':
		case 'has_albums':
		case 'has_tags':
			return 'true';
		case 'media_type':
			return 'IMAGE';
		case 'visibility':
			return 'timeline';
		case 'rating':
			return 'gte';
		case 'date':
		case 'created_date':
			return 'after';
		case 'description':
		case 'filename':
		case 'original_path':
			return 'like';
		case 'file_size':
			return 'gte';
		case 'ocr':
			return 'matches';
		default:
			return 'eq';
	}
}

function getDefaultValueForField(field) {
	if (['people', 'albums', 'tags', 'country', 'state', 'city', 'camera', 'make', 'lens'].includes(field)) {
		return [];
	}
	if (['favorite', 'has_people', 'has_albums', 'has_tags'].includes(field)) {
		return true;
	}
	if (field === 'media_type') return 'IMAGE';
	if (field === 'visibility') return 'timeline';
	if (field === 'rating') return 3;
	if (field === 'file_size') return 10;
	return '';
}

function getFieldOptionsList(field) {
	const m = state.metadata || {};
	if (field === 'people') return (m.people || []).map(p => ({ value: p.id, label: p.label }));
	if (field === 'albums') return (m.albums || []).map(a => ({ value: a.id, label: a.count ? `${a.label} (${a.count})` : a.label }));
	if (field === 'tags') return (m.tags || []).map(t => ({ value: t.id, label: t.label }));
	if (field === 'country') return (m.countries || []).map(v => ({ value: v, label: v }));
	if (field === 'state') return (m.states || []).map(v => ({ value: v, label: v }));
	if (field === 'city') return (m.cities || []).map(v => ({ value: v, label: v }));
	if (field === 'camera') return (m.cameras || []).map(v => ({ value: v, label: v }));
	if (field === 'make') return (m.makes || []).map(v => ({ value: v, label: v }));
	if (field === 'lens') return (m.lenses || []).map(v => ({ value: v, label: v }));
	return [];
}

// ==========================================================================
// Tree Manipulation
// ==========================================================================

function findNode(group, id) {
	if (!group) return null;
	if (group.id === id) return group;
	if (!group.children) return null;
	for (const child of group.children) {
		if (child.id === id) return child;
		if (child.type === 'group') {
			const res = findNode(child, id);
			if (res) return res;
		}
	}
	return null;
}

function findGroupAndIndex(group, id) {
	if (!group || !group.children) return null;
	for (let i = 0; i < group.children.length; i++) {
		if (group.children[i].id === id) {
			return { parent: group, index: i, node: group.children[i] };
		}
		if (group.children[i].type === 'group') {
			const res = findGroupAndIndex(group.children[i], id);
			if (res) return res;
		}
	}
	return null;
}

window.rtAddRule = function(groupId, defaultField) {
	const group = findNode(state.ruleTree, groupId);
	if (!group || group.type !== 'group') return;
	const field = defaultField || 'people';
	const newRule = {
		id: generateNodeId('r'),
		type: 'rule',
		field: field,
		operator: getDefaultOperatorForField(field),
		value: getDefaultValueForField(field)
	};
	if (field === 'file_size') newRule.sizeUnit = 'MB';
	group.children.push(newRule);
	renderRuleTree();
	syncFromRuleTree();
};

window.rtAddGroup = function(groupId) {
	const group = findNode(state.ruleTree, groupId);
	if (!group || group.type !== 'group') return;
	const childCombiner = (group.combiner || 'AND').toUpperCase() === 'AND' ? 'OR' : 'AND';
	group.children.push({
		id: generateNodeId('g'),
		type: 'group',
		combiner: childCombiner,
		children: [
			{
				id: generateNodeId('r'),
				type: 'rule',
				field: 'country',
				operator: 'in',
				value: []
			}
		]
	});
	renderRuleTree();
	syncFromRuleTree();
};

window.rtDeleteNode = function(id) {
	const info = findGroupAndIndex(state.ruleTree, id);
	if (!info) return;
	info.parent.children.splice(info.index, 1);
	renderRuleTree();
	syncFromRuleTree();
};

window.rtSetCombiner = function(groupId, combiner) {
	const group = findNode(state.ruleTree, groupId);
	if (!group) return;
	group.combiner = combiner;
	renderRuleTree();
	syncFromRuleTree();
};

window.rtChangeField = function(ruleId, newField) {
	const rule = findNode(state.ruleTree, ruleId);
	if (!rule) return;
	rule.field = newField;
	rule.operator = getDefaultOperatorForField(newField);
	rule.value = getDefaultValueForField(newField);
	delete rule.dateAfter;
	delete rule.dateBefore;
	delete rule.sizeUnit;
	if (newField === 'file_size') rule.sizeUnit = 'MB';
	renderRuleTree();
	syncFromRuleTree();
};

window.rtChangeOperator = function(ruleId, newOp) {
	const rule = findNode(state.ruleTree, ruleId);
	if (!rule) return;
	rule.operator = newOp;
	if (['favorite', 'has_people', 'has_albums', 'has_tags'].includes(rule.field)) {
		rule.value = (newOp === 'true');
	} else if (rule.field === 'media_type' || rule.field === 'visibility') {
		rule.value = newOp;
	} else if (rule.field === 'date' || rule.field === 'created_date') {
		if (newOp === 'after') delete rule.dateBefore;
		else if (newOp === 'before') delete rule.dateAfter;
	} else if (['country', 'state', 'city', 'camera', 'make', 'lens'].includes(rule.field)) {
		if (['in', 'notIn', 'eq'].includes(newOp) && !Array.isArray(rule.value)) {
			rule.value = [];
		}
	} else if (rule.field === 'rating') {
		if (['gte', 'eq', 'lte'].includes(newOp) && !Number.isFinite(parseInt(rule.value, 10))) {
			rule.value = 3;
		}
	}
	renderRuleTree();
	syncFromRuleTree();
};

window.rtSetSizeUnit = function(ruleId, unit) {
	const rule = findNode(state.ruleTree, ruleId);
	if (!rule) return;
	rule.sizeUnit = unit;
	syncFromRuleTree();
};

window.rtToggleMultiValue = function(ruleId, val, e) {
	if (e) {
		e.stopPropagation();
		e.preventDefault();
	}
	const rule = findNode(state.ruleTree, ruleId);
	if (!rule) return;
	if (!Array.isArray(rule.value)) rule.value = [];
	const idx = rule.value.indexOf(val);
	if (idx >= 0) {
		rule.value.splice(idx, 1);
	} else {
		rule.value.push(val);
	}
	renderRuleTree();
	syncFromRuleTree();
	const dd = document.getElementById('dropdown_' + ruleId);
	if (dd) dd.classList.add('open');
	const input = dd ? dd.parentElement.querySelector('.rt-chip-input') : null;
	if (input) input.focus();
};

window.rtRemoveMultiValue = function(ruleId, val, e) {
	if (e) {
		e.stopPropagation();
		e.preventDefault();
	}
	const rule = findNode(state.ruleTree, ruleId);
	if (!rule || !Array.isArray(rule.value)) return;
	rule.value = rule.value.filter(v => v !== val);
	renderRuleTree();
	syncFromRuleTree();
};

window.rtDuplicateRule = function(ruleId) {
	const info = findGroupAndIndex(state.ruleTree, ruleId);
	if (!info || info.node.type !== 'rule') return;
	const clone = JSON.parse(JSON.stringify(info.node));
	clone.id = generateNodeId('r');
	info.parent.children.splice(info.index + 1, 0, clone);
	renderRuleTree();
	syncFromRuleTree();
};

// --------------------------------------------------------------------------
// Selection & Regrouping (move existing conditions into subgroups)
// --------------------------------------------------------------------------

// Selected node IDs live outside `state` so selection never pollutes history snapshots.
const selectedRuleNodeIds = new Set();

// Returns the ancestor group chain (root first) for the node with `id`, or null.
function findNodePath(group, id, path = []) {
	if (!group || group.type !== 'group') return null;
	const nextPath = [...path, group];
	for (const child of group.children || []) {
		if (child.id === id) return nextPath;
		if (child.type === 'group') {
			const res = findNodePath(child, id, nextPath);
			if (res) return res;
		}
	}
	return null;
}

function collectNodeIds(node, out = new Set()) {
	if (!node) return out;
	if (node.id) out.add(node.id);
	if (node.type === 'group') (node.children || []).forEach(child => collectNodeIds(child, out));
	return out;
}

function pruneRuleSelection() {
	const valid = collectNodeIds(state.ruleTree);
	for (const id of [...selectedRuleNodeIds]) {
		if (id === state.ruleTree.id || !valid.has(id)) selectedRuleNodeIds.delete(id);
	}
}

// Selected nodes in document order, skipping nodes whose ancestor group is also
// selected (they travel with that ancestor).
function getEffectiveSelection(tree, selectedIds) {
	const result = [];
	(function visit(group) {
		for (const child of group.children || []) {
			if (selectedIds.has(child.id)) {
				result.push(child);
			} else if (child.type === 'group') {
				visit(child);
			}
		}
	})(tree);
	return result;
}

// Removes non-root groups that were emptied by a move (walking up emptied ancestors)
// and returns the removed group nodes.
function pruneEmptiedGroups(tree, candidateIds) {
	const pruned = [];
	const seen = new Set();
	for (const startId of candidateIds) {
		let currentId = startId;
		while (currentId && currentId !== tree.id && !seen.has(currentId)) {
			const info = findGroupAndIndex(tree, currentId);
			if (!info || info.node.type !== 'group' || info.node.children.length > 0) break;
			seen.add(currentId);
			info.parent.children.splice(info.index, 1);
			pruned.push(info.node);
			currentId = info.parent.id;
		}
	}
	return pruned;
}

// Wraps the selected nodes into a new subgroup placed inside their deepest common
// ancestor, at the position of the first selected node. Returns the new group or null.
function groupNodesIntoSubgroup(tree, selectedIds) {
	const nodes = getEffectiveSelection(tree, selectedIds);
	if (!nodes.length) return null;

	const paths = nodes.map(node => findNodePath(tree, node.id));
	if (paths.some(p => !p)) return null;
	let depth = 0;
	while (paths.every(p => depth < p.length && p[depth] === paths[0][depth])) depth++;
	const lca = paths[0][depth - 1];

	// The direct child of the LCA that contains (or is) the first selected node.
	const firstPath = paths[0];
	const anchorId = depth < firstPath.length ? firstPath[depth].id : nodes[0].id;

	const lcaCombiner = (lca.combiner || 'AND').toUpperCase();
	const newGroup = {
		id: generateNodeId('g'),
		type: 'group',
		combiner: lcaCombiner === 'AND' ? 'OR' : 'AND',
		children: []
	};
	const anchorIndex = lca.children.findIndex(child => child.id === anchorId);
	lca.children.splice(anchorIndex < 0 ? lca.children.length : anchorIndex, 0, newGroup);

	const sourceParents = new Map();
	for (const node of nodes) {
		const info = findGroupAndIndex(tree, node.id);
		if (!info) continue;
		sourceParents.set(info.parent.id, info.parent);
		info.parent.children.splice(info.index, 1);
		newGroup.children.push(node);
	}
	sourceParents.delete(newGroup.id);
	const pruned = pruneEmptiedGroups(tree, sourceParents.keys());
	const prunedSources = pruned.filter(g => sourceParents.has(g.id));

	// Preserve the original combiner instead of flipping it when all selected items
	// came from emptied source group(s) sharing one combiner, or when wrapping
	// everything in the LCA (leaving newGroup as its sole child).
	const allFromPrunedSources = sourceParents.size > 0 && prunedSources.length === sourceParents.size;
	if (allFromPrunedSources) {
		const combiners = new Set(prunedSources.map(g => (g.combiner || 'AND').toUpperCase()));
		if (combiners.size === 1) {
			newGroup.combiner = [...combiners][0];
		} else if (lca.children.length === 1 && lca.children[0] === newGroup) {
			newGroup.combiner = lcaCombiner;
		}
	} else if (lca.children.length === 1 && lca.children[0] === newGroup) {
		newGroup.combiner = lcaCombiner;
	}

	return newGroup;
}

// Groups that may receive the selected nodes (excludes selected groups and their descendants).
function getMoveTargetGroups(tree, selectedIds) {
	const nodes = getEffectiveSelection(tree, selectedIds);
	const excluded = new Set();
	nodes.forEach(node => {
		if (node.type === 'group') collectNodeIds(node, excluded);
	});
	const parentIds = new Set(nodes.map(node => {
		const path = findNodePath(tree, node.id);
		return path ? path[path.length - 1].id : null;
	}));
	const targets = [];
	(function visit(group, depth) {
		if (excluded.has(group.id)) return;
		// Skip the only parent when every selected node already lives there (no-op move).
		const isNoop = parentIds.size === 1 && parentIds.has(group.id);
		if (!isNoop) targets.push({ group, depth });
		for (const child of group.children || []) {
			if (child.type === 'group') visit(child, depth + 1);
		}
	})(tree, 0);
	return targets;
}

function moveNodesToGroup(tree, selectedIds, targetGroupId) {
	const target = findNode(tree, targetGroupId);
	if (!target || target.type !== 'group') return false;
	const nodes = getEffectiveSelection(tree, selectedIds);
	if (!nodes.length) return false;
	const forbidden = new Set();
	nodes.forEach(node => {
		if (node.type === 'group') collectNodeIds(node, forbidden);
	});
	if (forbidden.has(target.id)) return false;

	const targetHadChildrenBefore = target.children.length > 0;
	const sourceParents = new Map();
	for (const node of nodes) {
		const info = findGroupAndIndex(tree, node.id);
		if (!info) continue;
		sourceParents.set(info.parent.id, info.parent);
		info.parent.children.splice(info.index, 1);
		target.children.push(node);
	}
	sourceParents.delete(target.id);
	const pruned = pruneEmptiedGroups(tree, sourceParents.keys());
	const prunedSources = pruned.filter(g => sourceParents.has(g.id));

	// If target previously only wrapped the emptied source group(s) (so every
	// remaining child is one of the moved nodes) and all pruned source groups shared
	// one combiner, carry that combiner onto target so ANY/ALL is not lost.
	if (targetHadChildrenBefore && target.children.length === nodes.length && prunedSources.length > 0) {
		const combiners = new Set(prunedSources.map(g => (g.combiner || 'AND').toUpperCase()));
		if (combiners.size === 1) {
			target.combiner = [...combiners][0];
		}
	}
	return true;
}

// Replaces a subgroup with its children, in place.
// When the subgroup was the parent's sole child, carry its combiner up to the
// parent so ungrouping a wrapper does not reset ANY/ALL.
function ungroupNode(tree, groupId) {
	const info = findGroupAndIndex(tree, groupId);
	if (!info || info.node.type !== 'group') return false;
	if (info.parent.children.length === 1) {
		info.parent.combiner = (info.node.combiner || 'AND').toUpperCase();
	}
	info.parent.children.splice(info.index, 1, ...(info.node.children || []));
	return true;
}

function describeGroupForMenu(group, isRoot) {
	const combiner = (group.combiner || 'AND').toUpperCase() === 'AND' ? 'ALL' : 'ANY';
	const rules = (group.children || []).filter(child => child.type === 'rule');
	const subgroups = (group.children || []).length - rules.length;
	const parts = rules.slice(0, 2).map(rule => getHistoryFieldLabel(rule.field));
	if (rules.length > 2) parts.push(`+${rules.length - 2}`);
	if (subgroups) parts.push(`${subgroups} subgroup${subgroups === 1 ? '' : 's'}`);
	const name = isRoot ? 'Top level' : 'Subgroup';
	return `${name} (${combiner})${parts.length ? ': ' + parts.join(', ') : ''}`;
}

window.rtToggleSelect = function(nodeId, checked) {
	if (checked) selectedRuleNodeIds.add(nodeId);
	else selectedRuleNodeIds.delete(nodeId);
	renderRuleTree();
};

window.rtClearSelection = function() {
	selectedRuleNodeIds.clear();
	renderRuleTree();
};

window.rtGroupSelected = function() {
	const newGroup = groupNodesIntoSubgroup(state.ruleTree, selectedRuleNodeIds);
	if (!newGroup) return;
	selectedRuleNodeIds.clear();
	renderRuleTree();
	syncFromRuleTree();
};

window.rtMoveSelectedTo = function(groupId) {
	if (!groupId) return;
	if (!moveNodesToGroup(state.ruleTree, selectedRuleNodeIds, groupId)) return;
	selectedRuleNodeIds.clear();
	renderRuleTree();
	syncFromRuleTree();
};

window.rtUngroup = function(groupId) {
	if (!ungroupNode(state.ruleTree, groupId)) return;
	selectedRuleNodeIds.delete(groupId);
	renderRuleTree();
	syncFromRuleTree();
};

function renderSelectionBarHTML() {
	const count = getEffectiveSelection(state.ruleTree, selectedRuleNodeIds).length;
	if (!count) return '';
	const targets = getMoveTargetGroups(state.ruleTree, selectedRuleNodeIds);
	let moveOptions = '<option value="" selected>Move to…</option>';
	for (const { group, depth } of targets) {
		const indent = '\u00a0\u00a0'.repeat(depth) + (depth ? '↳ ' : '');
		moveOptions += `<option value="${escapeHtml(group.id)}">${escapeHtml(indent + describeGroupForMenu(group, depth === 0))}</option>`;
	}
	return `
		<div class="rt-selection-bar" role="toolbar" aria-label="Selected conditions">
			<span class="rt-selection-count">${count} selected</span>
			<button type="button" class="btn btn-xs btn-primary" onclick="rtGroupSelected()" title="Wrap the selected items in a new subgroup">⊞ Group into subgroup</button>
			<select class="rt-select-move" onchange="rtMoveSelectedTo(this.value)" aria-label="Move selected items to an existing group" ${targets.length ? '' : 'disabled'}>
				${moveOptions}
			</select>
			<button type="button" class="btn btn-xs btn-secondary" onclick="rtClearSelection()">Clear</button>
		</div>
	`;
}

function isMultiIdField(field) {
	return ['people', 'albums', 'tags'].includes(field);
}

window.rtHandleChipKeydown = function(ruleId, e) {
	const dd = document.getElementById('dropdown_' + ruleId);
	const visibleItems = dd ? Array.from(dd.querySelectorAll('.rt-dropdown-item')).filter(el => el.style.display !== 'none') : [];

	if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
		e.preventDefault();
		if (dd && !dd.classList.contains('open')) dd.classList.add('open');
		if (visibleItems.length === 0) return;
		const curIdx = visibleItems.findIndex(el => el.classList.contains('highlighted'));
		visibleItems.forEach(el => el.classList.remove('highlighted'));
		let nextIdx = e.key === 'ArrowDown' ? curIdx + 1 : curIdx - 1;
		if (nextIdx < 0) nextIdx = visibleItems.length - 1;
		if (nextIdx >= visibleItems.length) nextIdx = 0;
		const nextEl = visibleItems[nextIdx];
		nextEl.classList.add('highlighted');
		nextEl.scrollIntoView({ block: 'nearest' });
		return;
	}

	if (e.key === 'Escape') {
		if (dd) {
			dd.classList.remove('open');
			dd.querySelectorAll('.rt-dropdown-item.highlighted').forEach(el => el.classList.remove('highlighted'));
		}
		return;
	}

	if (e.key === 'Backspace' && e.target.value === '') {
		const rule = findNode(state.ruleTree, ruleId);
		if (rule && Array.isArray(rule.value) && rule.value.length > 0) {
			e.preventDefault();
			rule.value.pop();
			renderRuleTree();
			syncFromRuleTree();
			const reopened = document.getElementById('dropdown_' + ruleId);
			if (reopened) reopened.classList.add('open');
			const input = reopened ? reopened.parentElement.querySelector('.rt-chip-input') : null;
			if (input) input.focus();
		}
		return;
	}

	if (e.key === 'Enter') {
		e.preventDefault();
		const rule = findNode(state.ruleTree, ruleId);
		if (!rule) return;
		const highlighted = visibleItems.find(el => el.classList.contains('highlighted'));
		if (highlighted) {
			rtToggleMultiValue(ruleId, highlighted.dataset.value, e);
			return;
		}
		if (isMultiIdField(rule.field)) {
			if (visibleItems.length > 0) {
				rtToggleMultiValue(ruleId, visibleItems[0].dataset.value, e);
			}
			return;
		}
		const val = (e.target.value || '').trim();
		if (!val) return;
		if (!Array.isArray(rule.value)) rule.value = [];
		if (!rule.value.includes(val)) {
			rule.value.push(val);
		}
		renderRuleTree();
		syncFromRuleTree();
	}
};

window.rtSetScalarValue = function(ruleId, val) {
	const rule = findNode(state.ruleTree, ruleId);
	if (!rule) return;
	rule.value = val;
	syncFromRuleTree();
};

window.rtSetDateValue = function(ruleId, prop, val) {
	const rule = findNode(state.ruleTree, ruleId);
	if (!rule) return;
	rule[prop] = val;
	syncFromRuleTree();
};

window.rtOpenDropdown = function(ruleId, e) {
	if (e) e.stopPropagation();
	document.querySelectorAll('.rt-dropdown-menu.open').forEach(el => {
		if (el.id !== 'dropdown_' + ruleId) el.classList.remove('open');
	});
	const dd = document.getElementById('dropdown_' + ruleId);
	if (dd) dd.classList.add('open');
};

window.rtFilterDropdown = function(ruleId, query) {
	const dd = document.getElementById('dropdown_' + ruleId);
	if (!dd) return;
	const q = (query || '').toLowerCase().trim();
	let visibleCount = 0;
	dd.querySelectorAll('.rt-dropdown-item').forEach(item => {
		item.classList.remove('highlighted');
		const txt = item.textContent.toLowerCase();
		const matches = txt.includes(q);
		item.style.display = matches ? 'flex' : 'none';
		if (matches) visibleCount++;
	});
	const rule = findNode(state.ruleTree, ruleId);
	const emptyText = rule && isMultiIdField(rule.field)
		? 'No matching options found'
		: 'Press Enter to add custom value';
	let noMatch = dd.querySelector('.rt-no-match');
	if (visibleCount === 0) {
		if (!noMatch) {
			noMatch = document.createElement('div');
			noMatch.className = 'rt-no-match';
			noMatch.style.cssText = 'padding: 0.5rem 0.65rem; color: var(--text-muted); font-size: 0.75rem;';
			dd.appendChild(noMatch);
		}
		noMatch.textContent = emptyText;
		noMatch.style.display = 'block';
	} else if (noMatch) {
		noMatch.style.display = 'none';
	}
};

// ==========================================================================
// Rule Tree HTML Rendering
// ==========================================================================

function renderRuleTree() {
	const mount = document.getElementById('rule-tree-mount');
	if (!mount) return;
	pruneRuleSelection();
	mount.innerHTML = renderSelectionBarHTML() + renderGroupHTML(state.ruleTree, true);
}

function renderSelectCheckboxHTML(nodeId, label) {
	const checked = selectedRuleNodeIds.has(nodeId);
	return `<input type="checkbox" class="rt-select-node" ${checked ? 'checked' : ''} onchange="rtToggleSelect('${escapeHtml(nodeId)}', this.checked)" title="Select to group or move" aria-label="${escapeHtml(label)}">`;
}

function renderGroupHTML(group, isRoot) {
	const isAnd = (group.combiner || 'AND').toUpperCase() === 'AND';
	const isInverted = isRoot && !!state.invertQuery;
	const hasChildren = group.children && group.children.length > 0;
	const delBtn = !isRoot
		? `<button type="button" class="rt-btn-ungroup" onclick="rtUngroup('${group.id}')" title="Ungroup (move conditions to parent)">⇱</button>
		   <button type="button" class="rt-btn-del" onclick="rtDeleteNode('${group.id}')" title="Delete subgroup">✕</button>`
		: '';
	const selectBox = !isRoot ? renderSelectCheckboxHTML(group.id, 'Select subgroup') : '';
	const invertBtn = isRoot
		? `<button type="button" id="btn-invert-query" class="rt-invert-btn${isInverted ? ' active' : ''}" aria-pressed="${isInverted ? 'true' : 'false'}" onclick="rtToggleInvertQuery()" title="Invert the entire query to show assets that do NOT match these rules"><span aria-hidden="true">⇄</span> Invert</button>`
		: '';
	const groupHint = isInverted
		? 'of the following match (inverted — excluding matches):'
		: 'of the following match:';

	const header = `
		<div class="rt-group-header">
			<div class="rt-combiner-wrap">
				${selectBox}
				<div class="rt-combiner-pills">
					<button type="button" class="rt-combiner-btn and ${isAnd ? 'active and' : ''}" onclick="rtSetCombiner('${group.id}', 'AND')">ALL (AND)</button>
					<button type="button" class="rt-combiner-btn or ${!isAnd ? 'active or' : ''}" onclick="rtSetCombiner('${group.id}', 'OR')">ANY (OR)</button>
				</div>
				${invertBtn}
				<span class="rt-group-hint">${groupHint}</span>
			</div>
			<div class="rt-group-actions">
				<button type="button" class="btn btn-xs btn-secondary" onclick="rtAddRule('${group.id}')">+ Condition</button>
				<button type="button" class="btn btn-xs btn-secondary" onclick="rtAddGroup('${group.id}')">+ Subgroup</button>
				${delBtn}
			</div>
		</div>
	`;

	let childrenHTML = '<div class="rt-group-children">';
	if (!hasChildren) {
		childrenHTML += `<div class="rt-empty-group">Empty filter (matches all assets). Click <strong>+ Condition</strong> or <strong>+ Subgroup</strong> to add rules.</div>`;
	} else {
		for (const child of group.children) {
			if (child.type === 'rule') {
				childrenHTML += renderRuleHTML(child);
			} else if (child.type === 'group') {
				childrenHTML += renderGroupHTML(child, false);
			}
		}
	}
	childrenHTML += '</div>';

	return `
		<div class="rt-group ${isRoot ? 'rt-root' : 'rt-subgroup'}${isInverted ? ' rt-inverted' : ''}${!isRoot && selectedRuleNodeIds.has(group.id) ? ' rt-selected' : ''}" id="${group.id}" data-combiner="${isAnd ? 'AND' : 'OR'}">
			${header}
			${childrenHTML}
		</div>
	`;
}

window.rtToggleInvertQuery = function() {
	const hadFocus = typeof document !== 'undefined' && document.activeElement && document.activeElement.id === 'btn-invert-query';
	state.invertQuery = !state.invertQuery;
	renderRuleTree();
	syncFromRuleTree();
	if (hadFocus && typeof document !== 'undefined' && typeof document.getElementById === 'function') {
		const btn = document.getElementById('btn-invert-query');
		if (btn && typeof btn.focus === 'function') btn.focus();
	}
};

window.rtSetRawValue = function(ruleId, text, inputEl) {
	const rule = findNode(state.ruleTree, ruleId);
	if (!rule) return;
	try {
		rule.rawValue = JSON.parse(text);
	} catch (err) {
		if (inputEl) {
			inputEl.classList.add('invalid');
			inputEl.title = 'Invalid JSON: ' + err.message;
		}
		return;
	}
	if (inputEl) {
		inputEl.classList.remove('invalid');
		inputEl.title = '';
	}
	syncFromRuleTree();
};

function renderRawRuleHTML(rule) {
	return `
		<div class="rt-rule rt-raw${selectedRuleNodeIds.has(rule.id) ? ' rt-selected' : ''}" id="${rule.id}">
			${renderSelectCheckboxHTML(rule.id, 'Select condition')}
			<span class="rt-raw-badge" title="This filter field has no visual control; it is kept and sent as raw JSON">🧩 ${escapeHtml(rule.rawKey)}</span>
			<div class="rt-value-box">
				<input type="text" class="rt-text-input rt-raw-input" spellcheck="false" value="${escapeHtml(JSON.stringify(rule.rawValue))}" onchange="rtSetRawValue('${escapeHtml(rule.id)}', this.value, this)" aria-label="Raw JSON value for ${escapeHtml(rule.rawKey)}">
			</div>
			<button type="button" class="rt-btn-dup" onclick="rtDuplicateRule('${escapeHtml(rule.id)}')" title="Duplicate condition">⧉</button>
			<button type="button" class="rt-btn-del" onclick="rtDeleteNode('${escapeHtml(rule.id)}')" title="Delete condition">✕</button>
		</div>
	`;
}

function renderRuleHTML(rule) {
	if (rule.field === 'raw') return renderRawRuleHTML(rule);
	let fieldSelect = `<select class="rt-select-field" onchange="rtChangeField('${rule.id}', this.value)">`;
	for (const opt of FIELD_DEFINITIONS) {
		fieldSelect += `<option value="${opt.value}" ${rule.field === opt.value ? 'selected' : ''}>${opt.label}</option>`;
	}
	fieldSelect += `</select>`;

	let opSelect = `<select class="rt-select-operator" onchange="rtChangeOperator('${rule.id}', this.value)">`;
	if (rule.field === 'people') {
		opSelect += `<option value="all" ${rule.operator === 'all' ? 'selected' : ''}>contains ALL of</option>`;
		opSelect += `<option value="any" ${rule.operator === 'any' ? 'selected' : ''}>contains ANY of</option>`;
		opSelect += `<option value="none" ${rule.operator === 'none' ? 'selected' : ''}>contains NONE of</option>`;
	} else if (['albums', 'tags'].includes(rule.field)) {
		opSelect += `<option value="any" ${rule.operator === 'any' ? 'selected' : ''}>is in ANY of</option>`;
		opSelect += `<option value="all" ${rule.operator === 'all' ? 'selected' : ''}>is in ALL of</option>`;
		opSelect += `<option value="none" ${rule.operator === 'none' ? 'selected' : ''}>is in NONE of</option>`;
	} else if (['country', 'state', 'city', 'camera', 'make', 'lens'].includes(rule.field)) {
		opSelect += `<option value="in" ${rule.operator === 'in' ? 'selected' : ''}>is one of (IN)</option>`;
		opSelect += `<option value="notIn" ${rule.operator === 'notIn' ? 'selected' : ''}>is NOT one of</option>`;
		opSelect += `<option value="eq" ${rule.operator === 'eq' ? 'selected' : ''}>equals (EQ)</option>`;
		opSelect += `<option value="isNull" ${rule.operator === 'isNull' ? 'selected' : ''}>is empty / unknown</option>`;
		opSelect += `<option value="isNotNull" ${rule.operator === 'isNotNull' ? 'selected' : ''}>is not empty</option>`;
	} else if (['favorite', 'has_people', 'has_albums', 'has_tags'].includes(rule.field)) {
		opSelect += `<option value="true" ${rule.operator === 'true' ? 'selected' : ''}>is True (Yes)</option>`;
		opSelect += `<option value="false" ${rule.operator === 'false' ? 'selected' : ''}>is False (No)</option>`;
	} else if (rule.field === 'media_type') {
		opSelect += `<option value="IMAGE" ${rule.operator === 'IMAGE' ? 'selected' : ''}>Photos only (IMAGE)</option>`;
		opSelect += `<option value="VIDEO" ${rule.operator === 'VIDEO' ? 'selected' : ''}>Videos only (VIDEO)</option>`;
		opSelect += `<option value="MOTION" ${rule.operator === 'MOTION' ? 'selected' : ''}>Motion / Live Photos</option>`;
	} else if (rule.field === 'visibility') {
		opSelect += `<option value="timeline" ${rule.operator === 'timeline' ? 'selected' : ''}>Timeline</option>`;
		opSelect += `<option value="archive" ${rule.operator === 'archive' ? 'selected' : ''}>Archived</option>`;
		opSelect += `<option value="hidden" ${rule.operator === 'hidden' ? 'selected' : ''}>Hidden</option>`;
		opSelect += `<option value="locked" ${rule.operator === 'locked' ? 'selected' : ''}>Locked</option>`;
	} else if (rule.field === 'rating') {
		opSelect += `<option value="gte" ${rule.operator === 'gte' ? 'selected' : ''}>at least (>=)</option>`;
		opSelect += `<option value="eq" ${rule.operator === 'eq' ? 'selected' : ''}>equals (=)</option>`;
		opSelect += `<option value="lte" ${rule.operator === 'lte' ? 'selected' : ''}>at most (<=)</option>`;
		opSelect += `<option value="isNull" ${rule.operator === 'isNull' ? 'selected' : ''}>is unrated (null)</option>`;
		opSelect += `<option value="isNotNull" ${rule.operator === 'isNotNull' ? 'selected' : ''}>is rated (not null)</option>`;
	} else if (rule.field === 'date') {
		opSelect += `<option value="after" ${rule.operator === 'after' ? 'selected' : ''}>Taken on/after</option>`;
		opSelect += `<option value="before" ${rule.operator === 'before' ? 'selected' : ''}>Taken on/before</option>`;
		opSelect += `<option value="between" ${rule.operator === 'between' ? 'selected' : ''}>Between dates</option>`;
	} else if (rule.field === 'created_date') {
		opSelect += `<option value="after" ${rule.operator === 'after' ? 'selected' : ''}>Added on/after</option>`;
		opSelect += `<option value="before" ${rule.operator === 'before' ? 'selected' : ''}>Added on/before</option>`;
		opSelect += `<option value="between" ${rule.operator === 'between' ? 'selected' : ''}>Between dates</option>`;
	} else if (['description', 'filename', 'original_path'].includes(rule.field)) {
		opSelect += `<option value="like" ${rule.operator === 'like' ? 'selected' : ''}>contains (LIKE)</option>`;
		opSelect += `<option value="notLike" ${rule.operator === 'notLike' ? 'selected' : ''}>does not contain</option>`;
		opSelect += `<option value="eq" ${rule.operator === 'eq' ? 'selected' : ''}>equals (EQ)</option>`;
		opSelect += `<option value="startsWith" ${rule.operator === 'startsWith' ? 'selected' : ''}>starts with</option>`;
		opSelect += `<option value="endsWith" ${rule.operator === 'endsWith' ? 'selected' : ''}>ends with</option>`;
	} else if (rule.field === 'file_size') {
		opSelect += `<option value="gte" ${rule.operator === 'gte' ? 'selected' : ''}>at least (>=)</option>`;
		opSelect += `<option value="lte" ${rule.operator === 'lte' ? 'selected' : ''}>at most (<=)</option>`;
		opSelect += `<option value="eq" ${rule.operator === 'eq' ? 'selected' : ''}>equals (=)</option>`;
	} else if (rule.field === 'ocr') {
		opSelect += `<option value="matches" selected>matches text</option>`;
	}
	opSelect += `</select>`;

	let valueBox = `<div class="rt-value-box">`;
	const isNullCheck = rule.operator === 'isNull' || rule.operator === 'isNotNull';
	const isMulti = !isNullCheck && ['people', 'albums', 'tags', 'country', 'state', 'city', 'camera', 'make', 'lens'].includes(rule.field);

	if (isNullCheck) {
		valueBox += `<span style="font-size: 0.78rem; color: var(--text-muted); font-style: italic;">Active condition</span>`;
	} else if (isMulti) {
		const available = getFieldOptionsList(rule.field);
		const selectedVals = Array.isArray(rule.value) ? rule.value : [];

		let chips = '';
		for (const val of selectedVals) {
			const matched = available.find(a => a.value === val);
			const label = matched ? matched.label : val;
			chips += `
				<span class="rt-chip" title="${escapeHtml(val)}">
					<span>${escapeHtml(label)}</span>
					<button type="button" class="rt-chip-x" data-action="remove-chip" data-rule-id="${escapeHtml(rule.id)}" data-value="${escapeHtml(val)}" aria-label="Remove ${escapeHtml(label)}">✕</button>
				</span>
			`;
		}

		let dropdownItems = '';
		for (const opt of available) {
			const isSel = selectedVals.includes(opt.value);
			dropdownItems += `
				<div class="rt-dropdown-item ${isSel ? 'selected' : ''}" data-action="toggle-opt" data-rule-id="${escapeHtml(rule.id)}" data-value="${escapeHtml(opt.value)}">
					<span>${escapeHtml(opt.label)}</span>
					${isSel ? '<span>✓</span>' : ''}
				</div>
			`;
		}

		valueBox += `
			<div class="rt-chips-container" data-action="open-dd" data-rule-id="${escapeHtml(rule.id)}">
				${chips}
				<input
					type="text"
					class="rt-chip-input"
					placeholder="${selectedVals.length ? '' : 'Search or type + Enter...'}"
					onfocus="rtOpenDropdown('${escapeHtml(rule.id)}', event)"
					oninput="rtFilterDropdown('${escapeHtml(rule.id)}', this.value)"
					onkeydown="rtHandleChipKeydown('${escapeHtml(rule.id)}', event)"
				>
			</div>
			<div class="rt-dropdown-menu scroller" id="dropdown_${escapeHtml(rule.id)}">
				${dropdownItems || '<div style="padding: 0.5rem 0.65rem; color: var(--text-muted); font-size: 0.75rem;">Type a value and press Enter</div>'}
			</div>
		`;
	} else if (rule.field === 'date' || rule.field === 'created_date') {
		if (rule.operator === 'between') {
			valueBox += `
				<div style="display: flex; align-items: center; gap: 0.35rem; flex-wrap: wrap;">
					<input type="date" class="rt-date-input" value="${escapeHtml(rule.dateAfter || '')}" onchange="rtSetDateValue('${rule.id}', 'dateAfter', this.value)">
					<span style="font-size: 0.75rem; color: var(--text-secondary);">to</span>
					<input type="date" class="rt-date-input" value="${escapeHtml(rule.dateBefore || '')}" onchange="rtSetDateValue('${rule.id}', 'dateBefore', this.value)">
				</div>
			`;
		} else {
			const prop = (rule.operator === 'before') ? 'dateBefore' : 'dateAfter';
			valueBox += `
				<input type="date" class="rt-date-input" style="width: 100%;" value="${escapeHtml(rule[prop] || '')}" onchange="rtSetDateValue('${rule.id}', '${prop}', this.value)">
			`;
		}
	} else if (rule.field === 'rating') {
		const parsedRating = parseInt(rule.value, 10);
		const curRating = Number.isFinite(parsedRating) ? parsedRating : 3;
		valueBox += `<select class="rt-select-field" style="width: 100%;" onchange="rtSetScalarValue('${escapeHtml(rule.id)}', parseInt(this.value, 10))">`;
		if (curRating === 0) {
			valueBox += `<option value="0" selected>Unrated (0 Stars)</option>`;
		}
		for (let r = 1; r <= 5; r++) {
			valueBox += `<option value="${r}" ${curRating === r ? 'selected' : ''}>${'★'.repeat(r)} (${r} Star${r > 1 ? 's' : ''})</option>`;
		}
		valueBox += `</select>`;
	} else if (rule.field === 'file_size') {
		const curUnit = rule.sizeUnit || 'MB';
		const curVal = rule.value === null || rule.value === undefined ? '' : rule.value;
		valueBox += `
			<div style="display: flex; align-items: center; gap: 0.35rem;">
				<input
					type="number"
					min="0"
					step="any"
					class="rt-text-input"
					style="flex: 1; min-width: 80px;"
					placeholder="Size..."
					value="${escapeHtml(curVal)}"
					oninput="rtSetScalarValue('${escapeHtml(rule.id)}', this.value === '' ? '' : Number(this.value))"
				>
				<select class="rt-select-field" style="min-width: 72px; width: auto;" onchange="rtSetSizeUnit('${escapeHtml(rule.id)}', this.value)">
					${['B', 'KB', 'MB', 'GB'].map(u => `<option value="${u}" ${curUnit === u ? 'selected' : ''}>${u}</option>`).join('')}
				</select>
			</div>
		`;
	} else if (['description', 'filename', 'original_path', 'ocr'].includes(rule.field)) {
		const placeholder = rule.field === 'original_path' ? 'e.g. /External/2024/...' : 'Enter text pattern...';
		valueBox += `
			<input
				type="text"
				class="rt-text-input"
				placeholder="${placeholder}"
				value="${escapeHtml(rule.value || '')}"
				oninput="rtSetScalarValue('${rule.id}', this.value)"
			>
		`;
	} else {
		valueBox += `<span style="font-size: 0.78rem; color: var(--text-muted); font-style: italic;">Active condition</span>`;
	}
	valueBox += `</div>`;

	return `
		<div class="rt-rule${selectedRuleNodeIds.has(rule.id) ? ' rt-selected' : ''}" id="${rule.id}">
			${renderSelectCheckboxHTML(rule.id, 'Select condition')}
			${fieldSelect}
			${opSelect}
			${valueBox}
			<button type="button" class="rt-btn-dup" onclick="rtDuplicateRule('${escapeHtml(rule.id)}')" title="Duplicate condition">⧉</button>
			<button type="button" class="rt-btn-del" onclick="rtDeleteNode('${escapeHtml(rule.id)}')" title="Delete condition">✕</button>
		</div>
	`;
}

// ==========================================================================
// Rule Tree <-> Immich SearchFilter JSON Compiler & Decompiler
// ==========================================================================

function compileRuleToBranch(rule) {
	if (rule.field === 'raw') {
		if (!rule.rawKey) return null;
		return { [rule.rawKey]: JSON.parse(JSON.stringify(rule.rawValue)) };
	}
	const branch = {};
	const { field, operator, value } = rule;

	if (operator === 'isNull' || operator === 'isNotNull') {
		// Implicit null / not-null check
	} else if (['favorite', 'media_type', 'visibility', 'rating', 'has_people', 'has_albums', 'has_tags'].includes(field)) {
		// Implicit scalar values
	} else if (field === 'date' || field === 'created_date') {
		const needsAfter = operator === 'after' || operator === 'between' || !operator;
		const needsBefore = operator === 'before' || operator === 'between';
		const hasAfter = needsAfter && !!rule.dateAfter;
		const hasBefore = needsBefore && !!rule.dateBefore;
		if (!hasAfter && !hasBefore) return null;
	} else if (field === 'file_size') {
		if (value === '' || value === null || value === undefined) return null;
		const num = Number(value);
		if (!Number.isFinite(num) || num < 0) return null;
	} else if (['description', 'filename', 'original_path', 'ocr'].includes(field)) {
		if (!value || String(value).trim() === '') return null;
	} else {
		if (!value || (Array.isArray(value) && value.length === 0)) return null;
	}

	const compileNullableStr = (apiKey) => {
		if (operator === 'isNull') branch[apiKey] = { eq: null };
		else if (operator === 'isNotNull') branch[apiKey] = { ne: null };
		else if (operator === 'eq') branch[apiKey] = { eq: Array.isArray(value) ? value[0] : value };
		else if (operator === 'notIn') branch[apiKey] = { notIn: Array.isArray(value) ? value : [value] };
		else branch[apiKey] = { in: Array.isArray(value) ? value : [value] };
	};

	switch (field) {
		case 'people':
			branch.personIds = { [operator || 'all']: Array.isArray(value) ? value : [value] };
			break;
		case 'albums':
			branch.albumIds = { [operator || 'any']: Array.isArray(value) ? value : [value] };
			break;
		case 'tags':
			branch.tagIds = { [operator || 'any']: Array.isArray(value) ? value : [value] };
			break;
		case 'country':
		case 'state':
		case 'city':
			compileNullableStr(field);
			break;
		case 'camera':
			compileNullableStr('model');
			break;
		case 'make':
			compileNullableStr('make');
			break;
		case 'lens':
			compileNullableStr('lensModel');
			break;
		case 'favorite':
			branch.isFavorite = { eq: operator === 'true' || value === true };
			break;
		case 'media_type':
			if (operator === 'MOTION' || value === 'MOTION') {
				branch.isMotion = { eq: true };
			} else {
				branch.type = { in: [operator || value || 'IMAGE'] };
			}
			break;
		case 'visibility':
			branch.visibility = { in: [operator || value || 'timeline'] };
			break;
		case 'rating': {
			if (operator === 'isNull') {
				branch.rating = { eq: null };
			} else if (operator === 'isNotNull') {
				branch.rating = { ne: null };
			} else {
				const op = ['gte', 'eq', 'lte'].includes(operator) ? operator : 'gte';
				const parsed = parseInt(value, 10);
				branch.rating = { [op]: Number.isFinite(parsed) ? parsed : 3 };
			}
			break;
		}
		case 'has_people':
			branch.hasPeople = { eq: operator === 'true' || value === true };
			break;
		case 'has_albums':
			branch.hasAlbums = { eq: operator === 'true' || value === true };
			break;
		case 'has_tags':
			branch.hasTags = { eq: operator === 'true' || value === true };
			break;
		case 'date':
		case 'created_date': {
			const apiKey = field === 'created_date' ? 'createdAt' : 'takenAt';
			branch[apiKey] = {};
			if ((operator === 'after' || operator === 'between' || !operator) && rule.dateAfter) {
				branch[apiKey].gte = rule.dateAfter;
			}
			if ((operator === 'before' || operator === 'between') && rule.dateBefore) {
				branch[apiKey].lte = rule.dateBefore;
			}
			break;
		}
		case 'description':
			branch.description = { [operator || 'like']: String(value).trim() };
			break;
		case 'filename':
			branch.originalFileName = { [operator || 'like']: String(value).trim() };
			break;
		case 'original_path':
			branch.originalPath = { [operator || 'like']: String(value).trim() };
			break;
		case 'file_size': {
			const op = ['gte', 'lte', 'eq'].includes(operator) ? operator : 'gte';
			const factors = { B: 1, KB: 1024, MB: 1048576, GB: 1073741824 };
			const factor = factors[rule.sizeUnit || 'MB'] || 1048576;
			branch.fileSizeInBytes = { [op]: Math.round(Number(value) * factor) };
			break;
		}
		case 'ocr':
			branch.ocr = { matches: String(value).trim() };
			break;
	}

	return Object.keys(branch).length > 0 ? branch : null;
}

// Keys whose `any` operator is a disjunction over IDs.
const ANY_LIST_KEYS = ['personIds', 'albumIds', 'tagIds'];

function hasAnyList(branch, key) {
	const v = branch && branch[key];
	return !!v && typeof v === 'object' && Array.isArray(v.any) && v.any.length > 0;
}

function withoutAnyList(branch, key) {
	const copy = { ...branch };
	const inner = { ...copy[key] };
	delete inner.any;
	if (Object.keys(inner).length > 0) copy[key] = inner;
	else delete copy[key];
	return copy;
}

// Merges two branches that are ANDed together, key by key.
//   all / none / notIn  -> union (AND of "contains all" is "contains every id")
//   in                  -> intersection (value must be in both lists)
// `any` lists cannot be merged in a single object (A-any AND B-any is not
// any(A+B)); see mergeBranchesMulti for those.
function mergeFilterBranches(left, right) {
	const merged = { ...left };
	for (const [key, value] of Object.entries(right)) {
		const existing = merged[key];
		if (existing && value && typeof existing === 'object' && typeof value === 'object' &&
			!Array.isArray(existing) && !Array.isArray(value)) {
			const combined = { ...existing };
			for (const [op, opVal] of Object.entries(value)) {
				if (Array.isArray(combined[op]) && Array.isArray(opVal)) {
					if (op === 'in') {
						const allowed = new Set(opVal);
						combined[op] = combined[op].filter(v => allowed.has(v));
					} else {
						combined[op] = Array.from(new Set([...combined[op], ...opVal]));
					}
				} else {
					combined[op] = opVal;
				}
			}
			merged[key] = combined;
		} else {
			merged[key] = value;
		}
	}
	return merged;
}

// ANDs two branches and returns the result as a list of branches (a disjunction).
// Two `any` lists on the same key are expanded into the cross product of
// `all: [x, y]` pairs, which is exactly (x1 OR x2) AND (y1 OR y2).
function mergeBranchesMulti(left, right) {
	const key = ANY_LIST_KEYS.find(k => hasAnyList(left, k) && hasAnyList(right, k));
	if (!key) return [mergeFilterBranches(left, right)];

	const leftSet = new Set(left[key].any);
	const rightSet = new Set(right[key].any);
	if (leftSet.size === rightSet.size && [...leftSet].every(v => rightSet.has(v))) {
		return mergeBranchesMulti(left, withoutAnyList(right, key));
	}

	const leftRest = withoutAnyList(left, key);
	const rightRest = withoutAnyList(right, key);
	const seen = new Set();
	const results = [];
	for (const x of left[key].any) {
		for (const y of right[key].any) {
			const pair = { [key]: { all: Array.from(new Set([x, y])) } };
			for (const base of mergeBranchesMulti(leftRest, rightRest)) {
				const merged = mergeFilterBranches(base, pair);
				const sig = JSON.stringify(merged);
				if (!seen.has(sig)) {
					seen.add(sig);
					results.push(merged);
				}
			}
		}
	}
	return results;
}

// Cross-multiplies two disjunctions of branches under AND. An empty list means "no constraint".
function crossBranchLists(listA, listB) {
	if (listA.length === 0) return listB;
	if (listB.length === 0) return listA;
	const out = [];
	for (const a of listA) {
		for (const b of listB) {
			out.push(...mergeBranchesMulti(a, b));
		}
	}
	return out;
}

function compileOrGroupToBranches(group) {
	if (!group || !group.children) return [];
	const branches = [];
	for (const child of group.children) {
		if (child.type === 'rule') {
			const b = compileRuleToBranch(child);
			if (b && Object.keys(b).length > 0) branches.push(b);
		} else if (child.type === 'group') {
			const childCombiner = (child.combiner || 'AND').toUpperCase();
			if (childCombiner === 'OR') {
				branches.push(...compileOrGroupToBranches(child));
			} else {
				const andRes = compileAndGroup(child);
				if (andRes.or && andRes.or.length > 0) {
					const direct = Object.assign({}, andRes);
					delete direct.or;
					for (const orBranch of andRes.or) {
						for (const merged of mergeBranchesMulti(direct, orBranch)) {
							if (Object.keys(merged).length > 0) branches.push(merged);
						}
					}
				} else if (Object.keys(andRes).length > 0) {
					branches.push(andRes);
				}
			}
		}
	}
	return branches.filter(b => b && Object.keys(b).length > 0 && !b.or);
}

function compileAndGroup(group) {
	if (!group || !group.children) return {};
	let root = {};
	let orBranches = [];

	// Merges `branch` into the shared top-level object. If that would require an
	// OR (two `any` lists on one key), the expansion moves into orBranches.
	const mergeIntoRoot = (branch) => {
		const merged = mergeBranchesMulti(root, branch);
		if (merged.length === 1) {
			root = merged[0];
		} else {
			orBranches = crossBranchLists(orBranches, merged);
			root = {};
		}
	};

	for (const child of group.children) {
		if (child.type === 'rule') {
			const b = compileRuleToBranch(child);
			if (b && Object.keys(b).length > 0) mergeIntoRoot(b);
		} else if (child.type === 'group') {
			const childCombiner = (child.combiner || 'AND').toUpperCase();
			if (childCombiner === 'OR') {
				const subBranches = compileOrGroupToBranches(child);
				if (subBranches.length > 0) {
					orBranches = crossBranchLists(orBranches, subBranches);
				}
			} else {
				const subAnd = compileAndGroup(child);
				if (subAnd.or && subAnd.or.length > 0) {
					orBranches = crossBranchLists(orBranches, subAnd.or);
					delete subAnd.or;
				}
				if (Object.keys(subAnd).length > 0) {
					mergeIntoRoot(subAnd);
				}
			}
		}
	}

	orBranches = orBranches.filter(b => b && Object.keys(b).length > 0 && !b.or);
	if (orBranches.length > 0) {
		root.or = orBranches;
	}
	return root;
}

function compileGroupToAST(group) {
	if (!group || !group.children || group.children.length === 0) return {};
	const combiner = (group.combiner || 'AND').toUpperCase();
	if (combiner === 'OR') {
		const branches = compileOrGroupToBranches(group);
		return branches.length > 0 ? { or: branches } : {};
	}
	return compileAndGroup(group);
}

const MAX_INVERTED_BRANCHES = 256;
const NULLABLE_FILTER_KEYS = new Set(['country', 'state', 'city', 'model', 'make', 'lensModel', 'rating']);
const NOT_IN_CAPABLE_KEYS = new Set([
	'country', 'state', 'city', 'model', 'make', 'lensModel',
	'rating', 'fileSizeInBytes', 'type', 'visibility',
	'checksum', 'encodedVideoPath', 'description', 'originalFileName', 'originalPath'
]);
const DATE_FILTER_KEYS = new Set(['takenAt', 'createdAt', 'updatedAt']);
const NUMBER_FILTER_KEYS = new Set(['rating', 'fileSizeInBytes']);
const PATTERN_OPS = ['like', 'notLike', 'startsWith', 'endsWith', 'matches'];

function escapeSqlLike(str) {
	return String(str).replace(/([%_\\])/g, '\\$1');
}

function canonicalJson(val) {
	if (val === null || typeof val !== 'object') return JSON.stringify(val);
	if (Array.isArray(val)) return '[' + val.map(canonicalJson).join(',') + ']';
	const keys = Object.keys(val).sort();
	return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJson(val[k])).join(',') + '}';
}

function pushUniqueWarning(warnings, msg) {
	if (warnings && msg && !warnings.includes(msg)) {
		warnings.push(msg);
	}
}

function parseComparableBound(key, op, rawVal) {
	if (NUMBER_FILTER_KEYS.has(key)) {
		const num = Number(rawVal);
		return Number.isFinite(num) ? { num, op, raw: num, isDateOnly: false } : null;
	}
	if (DATE_FILTER_KEYS.has(key)) {
		const s = String(rawVal || '').trim();
		if (!s) return null;
		const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(s);
		const num = isDateOnly
			? Date.parse(s + ((op === 'lte' || op === 'gt') ? 'T23:59:59.999Z' : 'T00:00:00.000Z'))
			: Date.parse(s);
		return Number.isFinite(num) ? { num, op, raw: rawVal, isDateOnly } : null;
	}
	return null;
}

function deduplicateBranches(branches) {
	const seen = new Set();
	const out = [];
	for (const b of branches) {
		if (!b || Object.keys(b).length === 0) continue;
		const sig = canonicalJson(b);
		if (!seen.has(sig)) {
			seen.add(sig);
			out.push(b);
		}
	}
	return out;
}

function negateIdsFilterOp(apiKey, op, ids) {
	if (!Array.isArray(ids) || ids.length === 0) return [];
	if (op === 'any') return [{ [apiKey]: { none: [...ids] } }];
	if (op === 'none') return [{ [apiKey]: { any: [...ids] } }];
	if (op === 'all') {
		return ids.length === 1
			? [{ [apiKey]: { none: [ids[0]] } }]
			: ids.map(id => ({ [apiKey]: { none: [id] } }));
	}
	return [];
}

function negateRawRuleToBranches(key, rawVal, warnings) {
	if (rawVal === undefined) return null;
	const isNullable = NULLABLE_FILTER_KEYS.has(key);
	const withNullable = branch => (isNullable ? [branch, { [key]: { eq: null } }] : [branch]);

	if (rawVal === null) return [{ [key]: { ne: null } }];
	if (typeof rawVal === 'boolean') return [{ [key]: { eq: !rawVal } }];
	if (typeof rawVal === 'string') {
		if (ANY_LIST_KEYS.includes(key)) return [{ [key]: { none: [rawVal] } }];
		if (DATE_FILTER_KEYS.has(key)) return [{ [key]: { lt: rawVal } }];
		if (['description', 'originalFileName', 'originalPath'].includes(key)) return [{ [key]: { notLike: rawVal } }];
		if (key === 'type' || key === 'visibility') return [{ [key]: { notIn: [rawVal] } }];
		return withNullable({ [key]: isNullable ? { notIn: [rawVal] } : { ne: rawVal } });
	}
	if (typeof rawVal === 'number') {
		return withNullable({ [key]: { ne: rawVal } });
	}
	if (Array.isArray(rawVal)) {
		if (rawVal.length === 0) return null;
		if (ANY_LIST_KEYS.includes(key)) return [{ [key]: { none: [...rawVal] } }];
		return withNullable({ [key]: { notIn: [...rawVal] } });
	}
	if (typeof rawVal !== 'object') {
		pushUniqueWarning(warnings, `Cannot invert raw filter "${key}" — this condition was skipped.`);
		return null;
	}

	const entries = Object.entries(rawVal);
	if (entries.length === 0) return null;

	const branches = [];
	for (const [op, val] of entries) {
		if (op === 'eq') {
			if (val === null) {
				branches.push({ [key]: { ne: null } });
			} else if (typeof val === 'boolean') {
				branches.push({ [key]: { eq: !val } });
			} else if (isNullable && typeof val === 'string') {
				branches.push(...withNullable({ [key]: { notIn: [val] } }));
			} else {
				branches.push(...withNullable({ [key]: { ne: val } }));
			}
		} else if (op === 'ne') {
			if (val === null) {
				branches.push({ [key]: { eq: null } });
			} else {
				branches.push(...withNullable({ [key]: { eq: val } }));
			}
		} else if (op === 'in') {
			const arr = Array.isArray(val) ? val : [val];
			if (arr.length > 0) branches.push(...withNullable({ [key]: { notIn: [...arr] } }));
		} else if (op === 'notIn') {
			const arr = Array.isArray(val) ? val : [val];
			if (arr.length > 0) branches.push(...withNullable({ [key]: { in: [...arr] } }));
		} else if (op === 'gt') {
			branches.push(...withNullable({ [key]: { lte: val } }));
		} else if (op === 'gte') {
			branches.push(...withNullable({ [key]: { lt: val } }));
		} else if (op === 'lt') {
			branches.push(...withNullable({ [key]: { gte: val } }));
		} else if (op === 'lte') {
			branches.push(...withNullable({ [key]: { gt: val } }));
		} else if (op === 'like') {
			branches.push({ [key]: { notLike: val } });
		} else if (op === 'notLike') {
			branches.push({ [key]: { like: val } });
		} else if (op === 'startsWith') {
			branches.push({ [key]: { notLike: escapeSqlLike(val) + '%' } });
		} else if (op === 'endsWith') {
			branches.push({ [key]: { notLike: '%' + escapeSqlLike(val) } });
		} else if (op === 'any' || op === 'none' || op === 'all') {
			const arr = Array.isArray(val) ? val : [val];
			branches.push(...negateIdsFilterOp(key, op, arr));
		} else {
			pushUniqueWarning(warnings, `Cannot invert operator "${key}.${op}" because Immich Search API v2 has no negative counterpart — this condition was skipped.`);
		}
	}

	const deduped = deduplicateBranches(branches);
	return deduped.length > 0 ? deduped : null;
}

function negateRuleToBranches(rule, warnings) {
	if (!rule || rule.type !== 'rule') return null;

	if (rule.field === 'raw') {
		if (!rule.rawKey) return null;
		return negateRawRuleToBranches(rule.rawKey, rule.rawValue, warnings);
	}

	if (rule.field === 'ocr') {
		const text = String(rule.value || '').trim();
		if (text) {
			pushUniqueWarning(warnings, `OCR Text ("${text}") cannot be inverted because Immich Search API v2 has no negative OCR operator — this condition was skipped.`);
		}
		return null;
	}

	// Inactive rules contribute nothing to either the normal or inverted query.
	if (!compileRuleToBranch(rule)) return null;

	const { field, operator, value } = rule;

	switch (field) {
		case 'people':
		case 'albums':
		case 'tags': {
			const apiKey = field === 'people' ? 'personIds' : (field === 'albums' ? 'albumIds' : 'tagIds');
			const ids = Array.isArray(value) ? value : [value];
			const op = operator || (field === 'people' ? 'all' : 'any');
			const out = negateIdsFilterOp(apiKey, op, ids);
			return out.length > 0 ? out : null;
		}
		case 'country':
		case 'state':
		case 'city':
		case 'camera':
		case 'make':
		case 'lens': {
			const apiKey = field === 'camera' ? 'model' : (field === 'lens' ? 'lensModel' : field);
			if (operator === 'isNull') return [{ [apiKey]: { ne: null } }];
			if (operator === 'isNotNull') return [{ [apiKey]: { eq: null } }];
			const vals = Array.isArray(value) ? value : [value];
			if (operator === 'notIn') {
				return [{ [apiKey]: { in: [...vals] } }, { [apiKey]: { eq: null } }];
			}
			const targets = operator === 'eq' ? [vals[0]] : [...vals];
			return [{ [apiKey]: { notIn: targets } }, { [apiKey]: { eq: null } }];
		}
		case 'favorite':
		case 'has_people':
		case 'has_albums':
		case 'has_tags': {
			const apiKeyMap = {
				favorite: 'isFavorite',
				has_people: 'hasPeople',
				has_albums: 'hasAlbums',
				has_tags: 'hasTags'
			};
			const isTrue = operator === 'true' || value === true;
			return [{ [apiKeyMap[field]]: { eq: !isTrue } }];
		}
		case 'media_type':
			if (operator === 'MOTION' || value === 'MOTION') {
				return [{ isMotion: { eq: false } }];
			}
			return [{ type: { notIn: [operator || value || 'IMAGE'] } }];
		case 'visibility':
			return [{ visibility: { notIn: [operator || value || 'timeline'] } }];
		case 'rating': {
			if (operator === 'isNull') return [{ rating: { ne: null } }];
			if (operator === 'isNotNull') return [{ rating: { eq: null } }];
			const parsed = parseInt(value, 10);
			const n = Number.isFinite(parsed) ? parsed : 3;
			if (operator === 'lte') return [{ rating: { gt: n } }, { rating: { eq: null } }];
			if (operator === 'eq') return [{ rating: { ne: n } }, { rating: { eq: null } }];
			return [{ rating: { lt: n } }, { rating: { eq: null } }];
		}
		case 'date':
		case 'created_date': {
			const apiKey = field === 'created_date' ? 'createdAt' : 'takenAt';
			const hasAfter = (operator === 'after' || operator === 'between' || !operator) && !!rule.dateAfter;
			const hasBefore = (operator === 'before' || operator === 'between') && !!rule.dateBefore;
			const out = [];
			if (hasAfter) out.push({ [apiKey]: { lt: rule.dateAfter } });
			if (hasBefore) out.push({ [apiKey]: { gt: rule.dateBefore } });
			return out.length > 0 ? out : null;
		}
		case 'description':
		case 'filename':
		case 'original_path': {
			const apiKey = field === 'filename' ? 'originalFileName' : (field === 'original_path' ? 'originalPath' : 'description');
			const v = String(value).trim();
			if (operator === 'notLike') return [{ [apiKey]: { like: v } }];
			if (operator === 'eq') return [{ [apiKey]: { ne: v } }];
			if (operator === 'startsWith') return [{ [apiKey]: { notLike: escapeSqlLike(v) + '%' } }];
			if (operator === 'endsWith') return [{ [apiKey]: { notLike: '%' + escapeSqlLike(v) } }];
			return [{ [apiKey]: { notLike: v } }];
		}
		case 'file_size': {
			const factors = { B: 1, KB: 1024, MB: 1048576, GB: 1073741824 };
			const factor = factors[rule.sizeUnit || 'MB'] || 1048576;
			const bytes = Math.round(Number(value) * factor);
			if (operator === 'lte') return [{ fileSizeInBytes: { gt: bytes } }];
			if (operator === 'eq') return [{ fileSizeInBytes: { ne: bytes } }];
			return [{ fileSizeInBytes: { lt: bytes } }];
		}
		default:
			return null;
	}
}

function pickTighterLowerBound(a, b) {
	if (!a) return b;
	if (!b) return a;
	if (a.num !== b.num) return a.num > b.num ? a : b;
	return a.op === 'gt' ? a : b;
}

function pickTighterUpperBound(a, b) {
	if (!a) return b;
	if (!b) return a;
	if (a.num !== b.num) return a.num < b.num ? a : b;
	return a.op === 'lt' ? a : b;
}

function boundsAllowValue(lower, upper, boundVal) {
	if (!boundVal) return true;
	if (lower && (boundVal.num < lower.num || (boundVal.num === lower.num && lower.op === 'gt'))) return false;
	if (upper && (boundVal.num > upper.num || (boundVal.num === upper.num && upper.op === 'lt'))) return false;
	return true;
}

// Merges two constraints for the same field under AND. Returns null if they contradict.
function mergeInvertedFieldConstraint(key, a, b, warnings) {
	if (!a || typeof a !== 'object' || Array.isArray(a)) return JSON.parse(JSON.stringify(b));
	if (!b || typeof b !== 'object' || Array.isArray(b)) return JSON.parse(JSON.stringify(a));

	const aEqNull = Object.prototype.hasOwnProperty.call(a, 'eq') && a.eq === null;
	const bEqNull = Object.prototype.hasOwnProperty.call(b, 'eq') && b.eq === null;
	const aNeNull = Object.prototype.hasOwnProperty.call(a, 'ne') && a.ne === null;
	const bNeNull = Object.prototype.hasOwnProperty.call(b, 'ne') && b.ne === null;
	const hasNonNullKey = obj => Object.keys(obj).some(k => !((k === 'eq' || k === 'ne') && obj[k] === null));
	const aHasOther = hasNonNullKey(a);
	const bHasOther = hasNonNullKey(b);

	if (aEqNull && (bNeNull || bHasOther)) return null;
	if (bEqNull && (aNeNull || aHasOther)) return null;
	if (aEqNull && bEqNull) return { eq: null };
	if (aNeNull && !aHasOther && bHasOther) return JSON.parse(JSON.stringify(b));
	if (bNeNull && !bHasOther && aHasOther) return JSON.parse(JSON.stringify(a));
	if (aNeNull && bNeNull && !aHasOther && !bHasOther) return { ne: null };

	// IDsFilter (personIds, albumIds, tagIds)
	if (ANY_LIST_KEYS.includes(key)) {
		const all = Array.from(new Set([...(a.all || []), ...(b.all || [])]));
		const none = Array.from(new Set([...(a.none || []), ...(b.none || [])]));
		const noneSet = new Set(none);
		if (all.some(id => noneSet.has(id))) return null;

		const rawAny = Array.isArray(a.any) ? a.any : (Array.isArray(b.any) ? b.any : null);
		const out = {};
		if (all.length > 0) out.all = all;
		if (none.length > 0) out.none = none;
		if (rawAny) {
			const filteredAny = rawAny.filter(id => !noneSet.has(id));
			if (filteredAny.length === 0) return null;
			const anySet = new Set(filteredAny);
			if (!all.some(id => anySet.has(id))) {
				out.any = filteredAny;
			}
		}
		return out;
	}

	// BoolFilter
	if (typeof a.eq === 'boolean' || typeof b.eq === 'boolean') {
		if (typeof a.eq === 'boolean' && typeof b.eq === 'boolean' && a.eq !== b.eq) return null;
		return { eq: typeof a.eq === 'boolean' ? a.eq : b.eq };
	}

	// Equality / set / range / pattern constraints
	let eqVal;
	const aHasEq = Object.prototype.hasOwnProperty.call(a, 'eq') && a.eq !== null && a.eq !== undefined;
	const bHasEq = Object.prototype.hasOwnProperty.call(b, 'eq') && b.eq !== null && b.eq !== undefined;
	if (aHasEq && bHasEq) {
		if (a.eq !== b.eq) return null;
		eqVal = a.eq;
	} else if (aHasEq) {
		eqVal = a.eq;
	} else if (bHasEq) {
		eqVal = b.eq;
	}

	let inArr = null;
	if (Array.isArray(a.in) && Array.isArray(b.in)) {
		const bSet = new Set(b.in);
		inArr = a.in.filter(v => bSet.has(v));
		if (inArr.length === 0) return null;
	} else if (Array.isArray(a.in)) {
		inArr = [...a.in];
	} else if (Array.isArray(b.in)) {
		inArr = [...b.in];
	}

	const neList = [];
	if (Object.prototype.hasOwnProperty.call(a, 'ne') && a.ne !== null && a.ne !== undefined) neList.push(a.ne);
	if (Object.prototype.hasOwnProperty.call(b, 'ne') && b.ne !== null && b.ne !== undefined && !neList.includes(b.ne)) {
		neList.push(b.ne);
	}
	const notInArr = Array.from(new Set([...(a.notIn || []), ...(b.notIn || [])]));

	let lower = null;
	let upper = null;
	if (DATE_FILTER_KEYS.has(key) || NUMBER_FILTER_KEYS.has(key)) {
		for (const src of [a, b]) {
			if (src.gt !== undefined && src.gt !== null) lower = pickTighterLowerBound(lower, parseComparableBound(key, 'gt', src.gt));
			if (src.gte !== undefined && src.gte !== null) lower = pickTighterLowerBound(lower, parseComparableBound(key, 'gte', src.gte));
			if (src.lt !== undefined && src.lt !== null) upper = pickTighterUpperBound(upper, parseComparableBound(key, 'lt', src.lt));
			if (src.lte !== undefined && src.lte !== null) upper = pickTighterUpperBound(upper, parseComparableBound(key, 'lte', src.lte));
		}
		if (lower && upper) {
			if (lower.num > upper.num) return null;
			if (lower.num === upper.num && (lower.op === 'gt' || upper.op === 'lt')) return null;
			if (lower.isDateOnly && upper.isDateOnly && lower.op === 'gt' && upper.op === 'lt' && upper.num - lower.num <= 1) {
				return null;
			}
		}
	}

	const excludedSet = new Set([...notInArr, ...neList]);

	if (inArr !== null) {
		inArr = inArr.filter(v => !excludedSet.has(v));
		if (NUMBER_FILTER_KEYS.has(key) && (lower || upper)) {
			inArr = inArr.filter(v => boundsAllowValue(lower, upper, parseComparableBound(key, 'eq', v)));
		}
		if (inArr.length === 0) return null;
	}

	if (eqVal !== undefined) {
		if (excludedSet.has(eqVal)) return null;
		if (inArr !== null && !inArr.includes(eqVal)) return null;
		if ((DATE_FILTER_KEYS.has(key) || NUMBER_FILTER_KEYS.has(key)) && (lower || upper)) {
			const eqBound = parseComparableBound(key, 'eq', eqVal);
			if (!boundsAllowValue(lower, upper, eqBound)) return null;
		}
	}

	const out = {};
	if (eqVal !== undefined) {
		out.eq = eqVal;
	} else {
		if (inArr !== null) {
			out.in = inArr;
		} else {
			if (NOT_IN_CAPABLE_KEYS.has(key)) {
				if (notInArr.length > 0 || neList.length > 1) {
					const combined = Array.from(new Set([...notInArr, ...neList]));
					if (combined.length > 0) out.notIn = combined;
				} else if (neList.length === 1) {
					out.ne = neList[0];
				}
			} else {
				if (neList.length > 1) {
					pushUniqueWarning(warnings, `Immich Search API v2 supports one "ne" value per field on ${key}; kept ${JSON.stringify(neList[0])} and skipped ${JSON.stringify(neList[1])}.`);
				}
				if (neList.length >= 1) out.ne = neList[0];
				if (notInArr.length > 0) out.notIn = notInArr;
			}
		}

		if (DATE_FILTER_KEYS.has(key) || NUMBER_FILTER_KEYS.has(key)) {
			if (lower) out[lower.op] = lower.raw;
			if (upper) out[upper.op] = upper.raw;
		} else {
			for (const op of ['gt', 'gte', 'lt', 'lte']) {
				const val = a[op] !== undefined ? a[op] : b[op];
				if (val !== undefined) out[op] = val;
			}
		}
	}

	for (const op of PATTERN_OPS) {
		if (a[op] !== undefined && b[op] !== undefined) {
			if (a[op] !== b[op]) {
				pushUniqueWarning(warnings, `Immich Search API v2 supports one "${op}" pattern per field per branch; kept "${a[op]}" on ${key} and skipped "${b[op]}".`);
			}
			out[op] = a[op];
		} else if (a[op] !== undefined) {
			out[op] = a[op];
		} else if (b[op] !== undefined) {
			out[op] = b[op];
		}
	}

	return Object.keys(out).length > 0 ? out : null;
}

function mergeTwoInvertedBranchesDirect(left, right, warnings) {
	const merged = {};
	for (const k of Object.keys(left)) {
		merged[k] = JSON.parse(JSON.stringify(left[k]));
	}
	for (const [k, val] of Object.entries(right)) {
		if (Object.prototype.hasOwnProperty.call(merged, k)) {
			const combined = mergeInvertedFieldConstraint(k, merged[k], val, warnings);
			if (combined === null) return null;
			merged[k] = combined;
		} else {
			merged[k] = JSON.parse(JSON.stringify(val));
		}
	}
	return merged;
}

function mergeTwoInvertedBranches(left, right, warnings) {
	const key = ANY_LIST_KEYS.find(k => hasAnyList(left, k) && hasAnyList(right, k));
	if (!key) {
		const m = mergeTwoInvertedBranchesDirect(left, right, warnings);
		return m ? [m] : [];
	}

	const leftSet = new Set(left[key].any);
	const rightSet = new Set(right[key].any);
	if (leftSet.size === rightSet.size && [...leftSet].every(v => rightSet.has(v))) {
		return mergeTwoInvertedBranches(left, withoutAnyList(right, key), warnings);
	}

	const leftRest = withoutAnyList(left, key);
	const rightRest = withoutAnyList(right, key);
	const results = [];
	for (const x of left[key].any) {
		for (const y of right[key].any) {
			const pair = { [key]: { all: Array.from(new Set([x, y])) } };
			for (const base of mergeTwoInvertedBranches(leftRest, rightRest, warnings)) {
				const merged = mergeTwoInvertedBranchesDirect(base, pair, warnings);
				if (merged) results.push(merged);
			}
		}
	}
	return deduplicateBranches(results);
}

function crossInvertedBranchLists(listA, listB, warnings) {
	if (listA.length === 0 || listB.length === 0) return [];
	const out = [];
	const seen = new Set();
	for (const a of listA) {
		for (const b of listB) {
			for (const m of mergeTwoInvertedBranches(a, b, warnings)) {
				const sig = canonicalJson(m);
				if (!seen.has(sig)) {
					seen.add(sig);
					out.push(m);
					if (out.length >= MAX_INVERTED_BRANCHES) {
						pushUniqueWarning(warnings, `Inverted query exceeded ${MAX_INVERTED_BRANCHES} OR branches and was truncated.`);
						return out;
					}
				}
			}
		}
	}
	return out;
}

function hasActiveConditions(node) {
	if (!node) return false;
	if (node.type === 'rule') {
		if (node.field === 'raw') return !!node.rawKey;
		if (node.field === 'ocr') return String(node.value || '').trim() !== '';
		return !!compileRuleToBranch(node);
	}
	if (node.type === 'group') {
		return (node.children || []).some(hasActiveConditions);
	}
	return false;
}

// Returns null if `node` has no invertible active conditions; returns [] if
// inverting `node` produces a logical contradiction; otherwise returns DNF branches.
function compileNodeNegated(node, warnings) {
	if (!node) return null;
	if (node.type === 'rule') {
		return negateRuleToBranches(node, warnings);
	}
	if (node.type !== 'group') return null;

	const childResults = [];
	for (const child of node.children || []) {
		const res = compileNodeNegated(child, warnings);
		if (res !== null) childResults.push(res);
	}
	if (childResults.length === 0) return null;

	const combiner = (node.combiner || 'AND').toUpperCase();
	if (combiner === 'AND') {
		// De Morgan: NOT(A AND B) = (NOT A) OR (NOT B)
		const combined = [];
		for (const list of childResults) {
			combined.push(...list);
		}
		const deduped = deduplicateBranches(combined);
		if (deduped.length > MAX_INVERTED_BRANCHES) {
			pushUniqueWarning(warnings, `Inverted query exceeded ${MAX_INVERTED_BRANCHES} OR branches and was truncated.`);
			return deduped.slice(0, MAX_INVERTED_BRANCHES);
		}
		return deduped;
	}

	// De Morgan: NOT(A OR B) = (NOT A) AND (NOT B)
	let acc = childResults[0];
	for (let i = 1; i < childResults.length; i++) {
		if (acc.length === 0) return [];
		acc = crossInvertedBranchLists(acc, childResults[i], warnings);
	}
	return acc;
}

function isBranchSubsumedBy(narrower, broader) {
	const broaderKeys = Object.keys(broader);
	const narrowerKeys = Object.keys(narrower);
	if (broaderKeys.length >= narrowerKeys.length) return false;
	return broaderKeys.every(k =>
		Object.prototype.hasOwnProperty.call(narrower, k) &&
		canonicalJson(narrower[k]) === canonicalJson(broader[k])
	);
}

function finalizeInvertedBranches(branches) {
	let cleaned = deduplicateBranches(branches);
	// Absorption: A OR (A AND B) == A
	cleaned = cleaned.filter((b, idx) =>
		!cleaned.some((other, otherIdx) => otherIdx !== idx && isBranchSubsumedBy(b, other))
	);

	if (cleaned.length === 0) {
		return { ast: {}, isContradiction: true };
	}
	if (cleaned.length === 1) {
		return { ast: cleaned[0], isContradiction: false };
	}

	// Factor out top-level keys identical across every branch when each branch retains at least one remaining key.
	const firstKeys = Object.keys(cleaned[0]);
	const commonKeys = firstKeys.filter(k => {
		const sig = canonicalJson(cleaned[0][k]);
		return cleaned.every(b => Object.prototype.hasOwnProperty.call(b, k) && canonicalJson(b[k]) === sig);
	});
	const canFactor = commonKeys.length > 0 && cleaned.every(b => Object.keys(b).length > commonKeys.length);
	if (!canFactor) {
		return { ast: { or: cleaned }, isContradiction: false };
	}

	const ast = {};
	for (const k of commonKeys) {
		ast[k] = JSON.parse(JSON.stringify(cleaned[0][k]));
	}
	ast.or = cleaned.map(b => {
		const copy = {};
		for (const k of Object.keys(b)) {
			if (!commonKeys.includes(k)) copy[k] = b[k];
		}
		return copy;
	});
	return { ast, isContradiction: false };
}

function compileRuleTree(group, { invert = false } = {}) {
	const baseAst = compileGroupToAST(group);
	if (!invert) {
		return {
			ast: baseAst,
			baseAst,
			warnings: [],
			isEmpty: Object.keys(baseAst).length === 0,
			isContradiction: false
		};
	}

	if (!hasActiveConditions(group)) {
		return {
			ast: {},
			baseAst,
			warnings: [],
			isEmpty: true,
			isContradiction: false
		};
	}

	const warnings = [];
	const branches = compileNodeNegated(group, warnings);
	if (branches === null) {
		return {
			ast: {},
			baseAst,
			warnings,
			isEmpty: true,
			isContradiction: false
		};
	}

	const finalized = finalizeInvertedBranches(branches);
	return {
		ast: finalized.ast,
		baseAst,
		warnings,
		isEmpty: false,
		isContradiction: finalized.isContradiction
	};
}

// Operators each visual field understands. A key using any other operator is kept
// as a raw rule so "Apply to Tree" never silently drops part of the filter.
const SUPPORTED_FILTER_OPS = {
	personIds: ['all', 'any', 'none'],
	albumIds: ['all', 'any', 'none'],
	tagIds: ['all', 'any', 'none'],
	country: ['eq', 'in', 'notIn', 'ne'],
	state: ['eq', 'in', 'notIn', 'ne'],
	city: ['eq', 'in', 'notIn', 'ne'],
	model: ['eq', 'in', 'notIn', 'ne'],
	make: ['eq', 'in', 'notIn', 'ne'],
	lensModel: ['eq', 'in', 'notIn', 'ne'],
	isFavorite: ['eq'],
	isMotion: ['eq'],
	hasPeople: ['eq'],
	hasAlbums: ['eq'],
	hasTags: ['eq'],
	rating: ['eq', 'gte', 'lte', 'ne'],
	takenAt: ['gte', 'lte'],
	createdAt: ['gte', 'lte'],
	description: ['like', 'notLike', 'eq', 'startsWith', 'endsWith'],
	originalFileName: ['like', 'notLike', 'eq', 'startsWith', 'endsWith'],
	originalPath: ['like', 'notLike', 'eq', 'startsWith', 'endsWith'],
	fileSizeInBytes: ['gte', 'lte', 'eq'],
	ocr: ['matches']
};

function bytesToValueAndUnit(bytes) {
	if (bytes > 0) {
		if (bytes % 1073741824 === 0) return { value: bytes / 1073741824, sizeUnit: 'GB' };
		if (bytes % 1048576 === 0) return { value: bytes / 1048576, sizeUnit: 'MB' };
		if (bytes % 1024 === 0) return { value: bytes / 1024, sizeUnit: 'KB' };
	}
	return { value: bytes, sizeUnit: 'B' };
}

function pushRawRule(key, val, children) {
	children.push({
		id: generateNodeId('r'),
		type: 'rule',
		field: 'raw',
		rawKey: key,
		rawValue: JSON.parse(JSON.stringify(val))
	});
}

function parseFieldToRules(key, val, children) {
	if (val === undefined) return;
	if (val === null) {
		if (['country', 'state', 'city', 'model', 'make', 'lensModel'].includes(key)) {
			const field = key === 'model' ? 'camera' : (key === 'lensModel' ? 'lens' : key);
			children.push({ id: generateNodeId('r'), type: 'rule', field, operator: 'isNull', value: [] });
		} else if (key === 'rating') {
			children.push({ id: generateNodeId('r'), type: 'rule', field: 'rating', operator: 'isNull', value: 3 });
		}
		return;
	}
	const supported = SUPPORTED_FILTER_OPS[key];
	if (supported && val && typeof val === 'object' && !Array.isArray(val) &&
		Object.keys(val).some(op => !supported.includes(op))) {
		pushRawRule(key, val, children);
		return;
	}
	if (key === 'personIds' || key === 'albumIds' || key === 'tagIds') {
		const field = key === 'personIds' ? 'people' : (key === 'albumIds' ? 'albums' : 'tags');
		if (Array.isArray(val)) {
			children.push({ id: generateNodeId('r'), type: 'rule', field, operator: 'any', value: val });
		} else if (typeof val === 'string') {
			children.push({ id: generateNodeId('r'), type: 'rule', field, operator: 'any', value: [val] });
		} else if (typeof val === 'object') {
			for (const op of ['all', 'any', 'none']) {
				if (Array.isArray(val[op]) && val[op].length > 0) {
					children.push({ id: generateNodeId('r'), type: 'rule', field, operator: op, value: val[op] });
				}
			}
		}
	} else if (['country', 'state', 'city', 'model', 'make', 'lensModel'].includes(key)) {
		const field = key === 'model' ? 'camera' : (key === 'lensModel' ? 'lens' : key);
		if (typeof val === 'string') {
			children.push({ id: generateNodeId('r'), type: 'rule', field, operator: 'eq', value: [val] });
		} else if (Array.isArray(val)) {
			children.push({ id: generateNodeId('r'), type: 'rule', field, operator: 'in', value: val });
		} else if (typeof val === 'object') {
			if (val.ne !== undefined && val.ne !== null) {
				pushRawRule(key, val, children);
				return;
			}
			if (val.eq === null) {
				children.push({ id: generateNodeId('r'), type: 'rule', field, operator: 'isNull', value: [] });
			} else if (val.eq !== undefined && val.eq !== '') {
				children.push({ id: generateNodeId('r'), type: 'rule', field, operator: 'eq', value: [val.eq] });
			}
			if (val.ne === null) {
				children.push({ id: generateNodeId('r'), type: 'rule', field, operator: 'isNotNull', value: [] });
			}
			for (const op of ['in', 'notIn']) {
				if (Array.isArray(val[op]) && val[op].length > 0) {
					children.push({ id: generateNodeId('r'), type: 'rule', field, operator: op, value: val[op] });
				}
			}
		}
	} else if (key === 'isFavorite') {
		const boolVal = typeof val === 'boolean' ? val : !!val.eq;
		children.push({ id: generateNodeId('r'), type: 'rule', field: 'favorite', operator: boolVal ? 'true' : 'false', value: boolVal });
	} else if (key === 'isMotion') {
		if (val === true || (typeof val === 'object' && val.eq === true)) {
			children.push({ id: generateNodeId('r'), type: 'rule', field: 'media_type', operator: 'MOTION', value: 'MOTION' });
		}
	} else if (key === 'type' || key === 'visibility') {
		// Only a single value maps onto the visual rule; anything richer stays as raw JSON.
		const field = key === 'type' ? 'media_type' : 'visibility';
		let single = null;
		if (typeof val === 'string') {
			single = val;
		} else if (val && typeof val === 'object') {
			const keys = Object.keys(val);
			if (keys.length === 1 && keys[0] === 'eq' && typeof val.eq === 'string') single = val.eq;
			else if (keys.length === 1 && keys[0] === 'in' && Array.isArray(val.in) && val.in.length === 1) single = val.in[0];
		}
		if (single !== null) {
			children.push({ id: generateNodeId('r'), type: 'rule', field, operator: single, value: single });
		} else {
			pushRawRule(key, val, children);
		}
	} else if (key === 'rating') {
		if (typeof val === 'number') {
			children.push({ id: generateNodeId('r'), type: 'rule', field: 'rating', operator: 'eq', value: val });
		} else if (typeof val === 'object') {
			if (val.ne !== undefined && val.ne !== null) {
				pushRawRule(key, val, children);
				return;
			}
			if (val.eq === null) {
				children.push({ id: generateNodeId('r'), type: 'rule', field: 'rating', operator: 'isNull', value: 3 });
			}
			if (val.ne === null) {
				children.push({ id: generateNodeId('r'), type: 'rule', field: 'rating', operator: 'isNotNull', value: 3 });
			}
			for (const op of ['eq', 'gte', 'lte']) {
				if (val[op] !== undefined && val[op] !== null) {
					children.push({ id: generateNodeId('r'), type: 'rule', field: 'rating', operator: op, value: val[op] });
				}
			}
		}
	} else if (key === 'hasPeople') {
		const b = typeof val === 'boolean' ? val : !!val.eq;
		children.push({ id: generateNodeId('r'), type: 'rule', field: 'has_people', operator: b ? 'true' : 'false', value: b });
	} else if (key === 'hasAlbums') {
		const b = typeof val === 'boolean' ? val : !!val.eq;
		children.push({ id: generateNodeId('r'), type: 'rule', field: 'has_albums', operator: b ? 'true' : 'false', value: b });
	} else if (key === 'hasTags') {
		const b = typeof val === 'boolean' ? val : !!val.eq;
		children.push({ id: generateNodeId('r'), type: 'rule', field: 'has_tags', operator: b ? 'true' : 'false', value: b });
	} else if (key === 'takenAt' || key === 'createdAt') {
		const field = key === 'createdAt' ? 'created_date' : 'date';
		const gte = (val.gte || '').slice(0, 10);
		const lte = (val.lte || '').slice(0, 10);
		const op = (gte && lte) ? 'between' : (lte ? 'before' : 'after');
		children.push({ id: generateNodeId('r'), type: 'rule', field, operator: op, dateAfter: gte, dateBefore: lte });
	} else if (key === 'description' || key === 'originalFileName' || key === 'originalPath') {
		const field = key === 'originalFileName' ? 'filename' : (key === 'originalPath' ? 'original_path' : 'description');
		if (typeof val === 'string') {
			children.push({ id: generateNodeId('r'), type: 'rule', field, operator: 'like', value: val });
		} else if (typeof val === 'object') {
			const knownOps = ['like', 'notLike', 'eq', 'startsWith', 'endsWith'];
			let pushed = false;
			for (const op of knownOps) {
				if (val[op] !== undefined) {
					children.push({ id: generateNodeId('r'), type: 'rule', field, operator: op, value: val[op] || '' });
					pushed = true;
				}
			}
			if (!pushed) {
				const firstOp = Object.keys(val)[0] || 'like';
				children.push({ id: generateNodeId('r'), type: 'rule', field, operator: firstOp, value: val[firstOp] || '' });
			}
		}
	} else if (key === 'fileSizeInBytes') {
		if (typeof val === 'number') {
			const { value, sizeUnit } = bytesToValueAndUnit(val);
			children.push({ id: generateNodeId('r'), type: 'rule', field: 'file_size', operator: 'eq', value, sizeUnit });
		} else if (typeof val === 'object') {
			for (const op of ['gte', 'lte', 'eq']) {
				if (typeof val[op] === 'number') {
					const { value, sizeUnit } = bytesToValueAndUnit(val[op]);
					children.push({ id: generateNodeId('r'), type: 'rule', field: 'file_size', operator: op, value, sizeUnit });
				}
			}
		}
	} else if (key === 'ocr') {
		children.push({ id: generateNodeId('r'), type: 'rule', field: 'ocr', operator: 'matches', value: val.matches || '' });
	} else if (key !== 'or') {
		// Fields the visual editor has no control for (libraryId, checksum, ...) are kept verbatim.
		pushRawRule(key, val, children);
	}
}

function astToRuleGroup(ast) {
	if (!ast || typeof ast !== 'object') return null;

	const directRules = [];
	for (const [key, val] of Object.entries(ast)) {
		if (key === 'or') continue;
		parseFieldToRules(key, val, directRules);
	}

	const hasOr = Array.isArray(ast.or) && ast.or.length > 0;
	if (!hasOr) {
		return {
			id: generateNodeId('g'),
			type: 'group',
			combiner: 'AND',
			children: directRules
		};
	}

	const orBranches = [];
	for (const branch of ast.or) {
		const grp = astToRuleGroup(branch);
		if (grp && grp.children) {
			if (grp.children.length === 1) {
				orBranches.push(grp.children[0]);
			} else if (grp.children.length > 1) {
				orBranches.push(grp);
			}
		}
	}

	if (directRules.length === 0) {
		return {
			id: generateNodeId('g'),
			type: 'group',
			combiner: 'OR',
			children: orBranches
		};
	}

	const children = [...directRules];
	if (orBranches.length > 0) {
		children.push({
			id: generateNodeId('g'),
			type: 'group',
			combiner: 'OR',
			children: orBranches
		});
	}
	return {
		id: generateNodeId('g'),
		type: 'group',
		combiner: 'AND',
		children
	};
}

// ==========================================================================
// Synchronization & Live Search
// ==========================================================================

function setJsonSyncStatus(kind, text) {
	const badge = document.getElementById('json-sync-badge');
	const box = document.getElementById('json-editor-box');
	const applyBtn = document.getElementById('btn-apply-json');
	if (!badge) return;

	badge.className = 'sync-badge';
	if (kind === 'valid') {
		badge.classList.add('sync-valid');
		if (box) box.classList.remove('has-error');
		if (applyBtn) applyBtn.disabled = false;
	} else if (kind === 'dirty') {
		badge.classList.add('sync-dirty');
		if (box) box.classList.remove('has-error');
		if (applyBtn) applyBtn.disabled = false;
	} else {
		badge.classList.add('sync-error');
		if (box) box.classList.add('has-error');
		if (applyBtn) applyBtn.disabled = true;
	}
	badge.textContent = text;
}

function updateInvertBanner(compiled) {
	if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
	const invBadge = document.getElementById('results-inverted-badge');
	if (invBadge) invBadge.hidden = !state.invertQuery;

	const banner = document.getElementById('rt-invert-banner');
	if (!banner) return;
	if (!state.invertQuery) {
		banner.hidden = true;
		banner.innerHTML = '';
		banner.classList.remove('has-warning');
		return;
	}

	const warnings = (compiled && compiled.warnings) || [];
	const isContradiction = !!(compiled && compiled.isContradiction);
	const isEmpty = !!(compiled && compiled.isEmpty);

	let headline = '⊘ Inverted query active — showing assets that do NOT match the rules below.';
	if (isContradiction) {
		headline = '⊘ Inverted query is a contradiction — no assets can match.';
	} else if (isEmpty && warnings.length === 0) {
		headline = '⊘ Invert is active, but there are no active conditions yet — add a condition to invert.';
	} else if (isEmpty && warnings.length > 0) {
		headline = '⊘ Could not invert the active condition(s).';
	}

	const smartNote = (state.searchMode === 'smart' && state.smartQuery && state.smartQuery.trim())
		? '<div class="rt-invert-banner-note">Smart Search inverts metadata filter rules only (the semantic phrase is not inverted).</div>'
		: '';
	const warningList = warnings.length > 0
		? `<ul class="rt-invert-warnings">${warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}</ul>`
		: '';

	banner.classList.toggle('has-warning', warnings.length > 0 || isContradiction);
	banner.innerHTML = `
		<div class="rt-invert-banner-body">
			<div class="rt-invert-banner-title">${escapeHtml(headline)}</div>
			${smartNote}
			${warningList}
		</div>
		<button type="button" class="btn btn-xs btn-ghost rt-invert-banner-off" onclick="rtToggleInvertQuery()">Turn off</button>
	`;
	banner.hidden = false;
}

function updateCodeViewers(compiledOrAst, skipFilterEditor) {
	const isCompiledObj = !!(compiledOrAst && Object.prototype.hasOwnProperty.call(compiledOrAst, 'ast') && Object.prototype.hasOwnProperty.call(compiledOrAst, 'baseAst'));
	const ast = isCompiledObj ? compiledOrAst.ast : compiledOrAst;
	const baseAst = isCompiledObj ? compiledOrAst.baseAst : compiledOrAst;
	const warnings = isCompiledObj ? (compiledOrAst.warnings || []) : [];
	const isContradiction = isCompiledObj ? !!compiledOrAst.isContradiction : false;

	const jsonStr = (ast && Object.keys(ast).length > 0) ? JSON.stringify(ast, null, 2) : '{}';
	const filterEditor = document.getElementById('filter-json-editor');
	if (filterEditor && !skipFilterEditor) {
		filterEditor.value = jsonStr;
		if (state.invertQuery) {
			if (isContradiction) {
				setJsonSyncStatus('dirty', '⊘ Inverted (matches 0 assets)');
			} else if (warnings.length > 0) {
				setJsonSyncStatus('dirty', '⚠️ Inverted with warnings');
			} else {
				setJsonSyncStatus('valid', '⊘ Synced with Tree (Inverted)');
			}
		} else {
			setJsonSyncStatus('valid', '✓ Synced with Tree');
		}
	}

	// Update URL query string without reloading
	const url = new URL(window.location.href);
	const defaults = state.defaults || { sampleSize: 24, searchMode: 'random', includeVideos: true, includeArchived: false };
	const baseJsonCompact = (baseAst && Object.keys(baseAst).length > 0) ? JSON.stringify(baseAst) : '{}';
	if (baseJsonCompact !== '{}') {
		url.searchParams.set('filter', baseJsonCompact);
	} else {
		url.searchParams.delete('filter');
	}
	if (state.invertQuery) {
		url.searchParams.set('invert', '1');
	} else {
		url.searchParams.delete('invert');
	}
	if (state.selectedUser) {
		url.searchParams.set('user', state.selectedUser);
	} else {
		url.searchParams.delete('user');
	}
	if (state.activeProfileId) {
		url.searchParams.set('profile', state.activeProfileId);
	} else {
		url.searchParams.delete('profile');
	}
	if (state.searchMode !== (defaults.searchMode || 'random')) {
		url.searchParams.set('mode', state.searchMode);
	} else {
		url.searchParams.delete('mode');
	}
	if (state.searchMode === 'smart' && state.smartQuery) {
		url.searchParams.set('q', state.smartQuery);
	} else {
		url.searchParams.delete('q');
	}
	if (state.searchMode === 'metadata' && (state.orderByField !== 'localDateTime' || state.orderByDirection !== 'desc')) {
		url.searchParams.set('sort', `${state.orderByField}:${state.orderByDirection}`);
	} else {
		url.searchParams.delete('sort');
	}
	if (state.sampleSize !== (defaults.sampleSize || 24)) {
		url.searchParams.set('limit', String(state.sampleSize));
	} else {
		url.searchParams.delete('limit');
	}
	if (state.includeVideos !== (defaults.includeVideos !== false)) {
		url.searchParams.set('videos', state.includeVideos ? '1' : '0');
	} else {
		url.searchParams.delete('videos');
	}
	if (state.includeArchived !== !!defaults.includeArchived) {
		url.searchParams.set('archived', state.includeArchived ? '1' : '0');
	} else {
		url.searchParams.delete('archived');
	}
	window.history.replaceState({}, '', url.toString());

	updateRequestAndCurlPreviews();
}

function updateRequestAndCurlPreviews() {
	const endpoint = { metadata: '/api/search/metadata', smart: '/api/search/smart' }[state.searchMode] || '/api/search/random';
	const hintEl = document.getElementById('endpoint-hint-label');
	if (hintEl) hintEl.textContent = 'POST ' + endpoint;

	const reqViewer = document.getElementById('request-body-viewer');
	if (reqViewer) {
		reqViewer.value = state.lastRequestBodyJson || '{}';
	}

	const curlViewer = document.getElementById('curl-viewer');
	if (curlViewer) {
		const baseUrl = state.immichUrl || 'http://localhost:2283';
		const bodyCompact = state.lastRequestBodyJson || '{}';
		const activeUser = state.selectedUser;
		const apiKeyPlaceholder = activeUser
			? `$IMMICH_API_KEY_${activeUser.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`
			: '$IMMICH_API_KEY';

		curlViewer.value = [
			`curl -X POST "${baseUrl}${endpoint}" \\`,
			`  -H "Content-Type: application/json" \\`,
			`  -H "x-api-key: ${apiKeyPlaceholder}" \\`,
			`  -d '${bodyCompact.replace(/'/g, "'\\''")}'`
		].join('\n');
	}
}

function syncFromRuleTree(opts = {}) {
	const compiled = compileRuleTree(state.ruleTree, { invert: state.invertQuery });
	state.lastCompileContradiction = compiled.isContradiction;
	state.lastCompileWarnings = compiled.warnings;
	updateInvertBanner(compiled);
	updateCodeViewers(compiled, opts.skipFilterEditor);
	if (!profileHistoryApplying) recordProfileHistory();
	scheduleLiveSearch(JSON.stringify(compiled.ast));
}

function scheduleLiveSearch(filterJsonStr, delay = 220) {
	if (searchDebounceTimer) {
		clearTimeout(searchDebounceTimer);
		searchDebounceTimer = null;
	}
	searchDebounceTimer = setTimeout(() => {
		searchDebounceTimer = null;
		runLiveSearch(filterJsonStr);
	}, delay);
}

async function runLiveSearch(filterJsonStr) {
	// Cancel any pending debounced search so it won't fire after this search
	if (searchDebounceTimer) {
		clearTimeout(searchDebounceTimer);
		searchDebounceTimer = null;
	}

	if (activeSearchController) {
		activeSearchController.abort();
	}
	activeSearchController = new AbortController();
	const controller = activeSearchController;
	const thisSeq = ++searchSequenceId;

	const countBadge = document.getElementById('results-count-badge');
	if (state.searchMode === 'smart' && !state.smartQuery.trim()) {
		// Nothing to search for yet; show a hint instead of an error.
		renderSearchResults({ assets: [], total: 0, totalExact: true });
		if (countBadge) countBadge.textContent = 'Type a phrase and press Enter';
		return { ok: true, skipped: true };
	}
	if (state.invertQuery && state.lastCompileContradiction) {
		state.lastRequestBodyJson = '{}';
		updateRequestAndCurlPreviews();
		renderSearchResults({ assets: [], total: 0, totalExact: true, countPending: false });
		return { ok: true, skipped: true };
	}
	if (countBadge) countBadge.textContent = 'Searching Immich...';

	const editorEl = document.getElementById('filter-json-editor');
	const rawFilter = filterJsonStr !== undefined ? filterJsonStr : (editorEl ? editorEl.value : '{}');

	const payload = {
		filterJson: rawFilter,
		user: state.selectedUser,
		limit: state.sampleSize,
		searchMode: state.searchMode,
		smartQuery: state.smartQuery,
		orderByField: state.orderByField,
		orderByDirection: state.orderByDirection,
		includeVideos: state.includeVideos,
		includeArchived: state.includeArchived
	};

	try {
		const resp = await fetch('/api/search', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			signal: controller.signal,
			body: JSON.stringify({ ...payload, skipCount: true })
		});

		const data = await resp.json();
		// If a newer search was dispatched while this request was in flight, ignore stale response
		if (thisSeq !== searchSequenceId) {
			return { ok: false, aborted: true };
		}
		renderSearchResults(data);
		// Thumbnails are already on screen; the exact total is fetched separately.
		if (data.countPending && !data.error) {
			fetchSearchCount(payload, thisSeq, controller);
		}
		return { ok: !data.error, skipped: false, error: data.error || null };
	} catch (err) {
		// If aborted or superseded by a newer search, drop silent without error
		if (thisSeq !== searchSequenceId || err.name === 'AbortError') {
			return { ok: false, aborted: true };
		}
		renderSearchResults({ error: err.message || 'Network request failed' });
		return { ok: false, skipped: false, error: err.message || 'Network request failed' };
	}
}

function updateCountBadge() {
	const countBadge = document.getElementById('results-count-badge');
	if (!countBadge) return;
	const shown = state.lastAssets.length;
	const total = state.lastTotal;
	const exact = state.lastTotalExact;
	if (shown === 0) {
		countBadge.textContent = '0 matching';
	} else if (state.searchMode === 'smart') {
		countBadge.textContent = `${shown.toLocaleString()} closest matches`;
	} else if (state.countPending) {
		countBadge.textContent = `Showing ${shown} · counting matches…`;
	} else if (total > shown) {
		countBadge.textContent = `${total.toLocaleString()}${exact ? '' : '+'} matching (showing ${shown})`;
	} else if (!exact) {
		countBadge.textContent = `${total.toLocaleString()}+ matching (showing ${shown})`;
	} else {
		countBadge.textContent = `All ${shown.toLocaleString()} matching shown`;
	}
}

function updateLoadMore() {
	const loadMoreWrap = document.getElementById('load-more-wrap');
	if (!loadMoreWrap) return;
	const shown = state.lastAssets.length;
	// While the count is pending, assume more exists whenever the page came back full.
	const hasMore = (state.countPending || state.searchMode === 'smart')
		? shown >= state.sampleSize
		: (state.lastTotal > shown || !state.lastTotalExact);
	loadMoreWrap.hidden = shown === 0 || !(hasMore && state.sampleSize < 200);
	const loadMoreBtn = document.getElementById('btn-load-more');
	if (loadMoreBtn) {
		let nextSize = 200;
		if (state.sampleSize < 48) nextSize = 48;
		else if (state.sampleSize < 96) nextSize = 96;
		else if (state.sampleSize < 144) nextSize = 144;
		loadMoreBtn.textContent = `Load More Assets (show ${nextSize})`;
	}
}

async function fetchSearchCount(payload, seq, controller) {
	try {
		const resp = await fetch('/api/search/count', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			signal: controller.signal,
			body: JSON.stringify(payload)
		});
		const data = await resp.json();
		if (seq !== searchSequenceId) return;
		if (data.error) {
			state.lastTotalExact = false;
		} else {
			state.lastTotal = data.total || 0;
			state.lastTotalExact = data.totalExact !== false;
		}
	} catch (err) {
		if (seq !== searchSequenceId || err.name === 'AbortError') return;
		state.lastTotalExact = false;
	}
	state.countPending = false;
	updateCountBadge();
	updateLoadMore();
}

function renderSearchResults(data) {
	const errEl = document.getElementById('results-error');
	const emptyEl = document.getElementById('results-empty');
	const gridEl = document.getElementById('assets-grid');
	const loadMoreWrap = document.getElementById('load-more-wrap');
	const countBadge = document.getElementById('results-count-badge');

	if (data.requestBodyJson) {
		state.lastRequestBodyJson = data.requestBodyJson;
		updateRequestAndCurlPreviews();
	}

	if (data.error) {
		if (errEl) {
			errEl.hidden = false;
			errEl.textContent = data.error;
		}
		if (emptyEl) emptyEl.hidden = true;
		if (gridEl) gridEl.innerHTML = '';
		if (loadMoreWrap) loadMoreWrap.hidden = true;
		if (countBadge) countBadge.textContent = 'Error';
		return;
	}

	if (errEl) errEl.hidden = true;
	const assets = data.assets || [];
	state.lastAssets = assets;

	const total = data.total || 0;
	const exact = data.totalExact !== false;
	state.lastTotal = total;
	state.lastTotalExact = exact;
	state.countPending = !!data.countPending;
	updateCountBadge();

	if (assets.length === 0) {
		if (emptyEl) emptyEl.hidden = false;
		if (gridEl) gridEl.innerHTML = '';
		if (loadMoreWrap) loadMoreWrap.hidden = true;
		return;
	}

	if (emptyEl) emptyEl.hidden = true;
	updateLoadMore();

	if (gridEl) {
		gridEl.innerHTML = assets.map((item, idx) => {
			const loc = [item.city, item.country].filter(Boolean).join(', ');
			const peopleStr = (item.people || []).join(', ');
			const camStr = [item.make, item.model].filter(Boolean).join(' ');

			return `
				<article class="asset-card" onclick="openAssetModal(${idx})" title="Click to inspect full details">
					<div class="asset-thumb-wrap">
						<img
							src="${escapeHtml(item.thumbnailUrl)}"
							alt="${escapeHtml(item.filename || 'Asset thumbnail')}"
							loading="lazy"
							class="asset-thumb-img"
						>
						<div class="asset-badges">
							${item.type === 'VIDEO' ? '<span class="badge-pill badge-video">▶ VIDEO</span>' : ''}
							${item.isFavorite ? '<span class="badge-pill badge-fav">♥</span>' : ''}
							${item.rating > 0 ? `<span class="badge-pill badge-rating">★ ${item.rating}</span>` : ''}
							${item.user ? `<button type="button" class="badge-pill badge-user interactive-badge" data-filter-account="${escapeHtml(item.user)}" title="Click to filter by @${escapeHtml(item.user)}">@${escapeHtml(item.user)}</button>` : ''}
						</div>
					</div>
					<div class="asset-meta">
						${item.takenAt ? `<div class="asset-meta-date">${escapeHtml(item.takenAt)}</div>` : ''}
						${loc ? `<div class="asset-meta-loc" title="${escapeHtml(loc)}">📍 ${escapeHtml(loc)}</div>` : ''}
						${peopleStr ? `<div class="asset-meta-people" title="${escapeHtml(peopleStr)}">👤 ${escapeHtml(peopleStr)}</div>` : ''}
						${camStr ? `<div class="asset-meta-cam" title="${escapeHtml(camStr)}">📷 ${escapeHtml(camStr)}</div>` : ''}
					</div>
				</article>
			`;
		}).join('');
	}
}

// ==========================================================================
// Asset Lightbox Dialog
// ==========================================================================

function resolveMetadataIdByName(list, name) {
	if (!Array.isArray(list) || !name) return '';
	const target = String(name).trim().toLowerCase();
	const exact = list.find(item => String(item.label || '').toLowerCase() === target);
	if (exact) return exact.id;
	const prefixed = list.find(item => String(item.label || '').toLowerCase().startsWith(target + ' (@'));
	return prefixed ? prefixed.id : '';
}

window.addQuickFilterFromAsset = function(field, value) {
	if (!field || value === undefined || value === null || value === '') return;
	let op = 'in';
	let ruleVal = [value];
	if (field === 'people') {
		op = 'all';
		const resolved = resolveMetadataIdByName(state.metadata.people, value);
		if (!resolved) return;
		ruleVal = [resolved];
	} else if (field === 'tags') {
		op = 'any';
		const resolved = resolveMetadataIdByName(state.metadata.tags, value);
		if (!resolved) return;
		ruleVal = [resolved];
	}

	if (!state.ruleTree || state.ruleTree.type !== 'group') {
		state.ruleTree = { id: 'root', type: 'group', combiner: 'AND', children: [] };
	} else if ((state.ruleTree.combiner || 'AND').toUpperCase() !== 'AND') {
		state.ruleTree = {
			id: generateNodeId('g'),
			type: 'group',
			combiner: 'AND',
			children: [state.ruleTree]
		};
	}

	state.ruleTree.children.push({
		id: generateNodeId('r'),
		type: 'rule',
		field,
		operator: op,
		value: ruleVal
	});

	const dialog = document.getElementById('asset-dialog');
	if (dialog && dialog.open) dialog.close();
	renderRuleTree();
	syncFromRuleTree();
};

window.openAssetModal = function(index) {
	const item = state.lastAssets[index];
	if (!item) return;

	state.lightboxIndex = index;
	const dialog = document.getElementById('asset-dialog');
	const titleEl = document.getElementById('asset-dialog-title');
	const bodyEl = document.getElementById('asset-dialog-body');
	const prevBtn = document.getElementById('btn-lightbox-prev');
	const nextBtn = document.getElementById('btn-lightbox-next');
	const counterEl = document.getElementById('lightbox-counter');
	if (!dialog || !bodyEl) return;

	if (titleEl) {
		titleEl.textContent = item.filename || item.id;
	}
	if (counterEl) {
		counterEl.textContent = `${index + 1} / ${state.lastAssets.length}`;
	}
	if (prevBtn) prevBtn.disabled = index <= 0;
	if (nextBtn) nextBtn.disabled = index >= state.lastAssets.length - 1;

	const mediaHtml = item.type === 'VIDEO'
		? `<video src="${escapeHtml(item.originalUrl)}" controls autoplay playsinline></video>`
		: `<img src="${escapeHtml(item.previewUrl)}" alt="${escapeHtml(item.filename)}">`;

	const locButtons = [
		item.city ? `<button type="button" class="meta-filter-btn" data-quick-field="city" data-quick-value="${escapeHtml(item.city)}" title="Filter by city">📍 ${escapeHtml(item.city)}</button>` : '',
		item.state ? `<span>${escapeHtml(item.state)}</span>` : '',
		item.country ? `<button type="button" class="meta-filter-btn" data-quick-field="country" data-quick-value="${escapeHtml(item.country)}" title="Filter by country">🌍 ${escapeHtml(item.country)}</button>` : ''
	].filter(Boolean).join(' ');

	const peopleButtons = (item.people || []).map(name => {
		const hasId = !!resolveMetadataIdByName(state.metadata.people, name);
		return hasId
			? `<button type="button" class="meta-filter-btn" data-quick-field="people" data-quick-value="${escapeHtml(name)}" title="Filter by ${escapeHtml(name)}">👤 ${escapeHtml(name)}</button>`
			: `<span class="meta-filter-btn" style="cursor:default;">👤 ${escapeHtml(name)}</span>`;
	}).join('');

	const tagButtons = (item.tags || []).map(label => {
		const hasId = !!resolveMetadataIdByName(state.metadata.tags, label);
		return hasId
			? `<button type="button" class="meta-filter-btn" data-quick-field="tags" data-quick-value="${escapeHtml(label)}" title="Filter by tag ${escapeHtml(label)}">🏷️ ${escapeHtml(label)}</button>`
			: `<span class="meta-filter-btn" style="cursor:default;">🏷️ ${escapeHtml(label)}</span>`;
	}).join('');

	const camParts = [item.make, item.model ? `<button type="button" class="meta-filter-btn" data-quick-field="camera" data-quick-value="${escapeHtml(item.model)}" title="Filter by camera model">📷 ${escapeHtml(item.model)}</button>` : '', item.lensModel].filter(Boolean).join(' · ');

	const statusBadges = [];
	if (item.isFavorite) statusBadges.push('<span class="badge-pill badge-fav">♥ Favorite</span>');
	if (item.rating > 0) statusBadges.push(`<span class="badge-pill badge-rating">${'★'.repeat(item.rating)} (${item.rating}/5)</span>`);
	if (item.isArchived) statusBadges.push('<span class="badge-pill badge-video">Archived</span>');

	bodyEl.innerHTML = `
		<div class="dialog-media-box">
			${mediaHtml}
		</div>
		<div class="dialog-meta-list">
			<div class="meta-row">
				<span class="meta-label">Asset ID</span>
				<span class="meta-val"><code>${escapeHtml(item.id)}</code></span>
			</div>
			${statusBadges.length ? `
			<div class="meta-row">
				<span class="meta-label">Status & Rating</span>
				<span class="meta-val" style="display:flex;gap:0.35rem;flex-wrap:wrap;">${statusBadges.join('')}</span>
			</div>` : ''}
			${item.user ? `
			<div class="meta-row">
				<span class="meta-label">Account</span>
				<span class="meta-val"><button type="button" class="badge-pill badge-user interactive-badge" data-filter-account="${escapeHtml(item.user)}" title="Filter by @${escapeHtml(item.user)}">@${escapeHtml(item.user)}</button></span>
			</div>` : ''}
			${item.takenAt ? `
			<div class="meta-row">
				<span class="meta-label">Date Taken</span>
				<span class="meta-val">${escapeHtml(item.takenAt)}</span>
			</div>` : ''}
			${locButtons ? `
			<div class="meta-row">
				<span class="meta-label">Location</span>
				<div class="meta-filter-chips">${locButtons}</div>
			</div>` : ''}
			${peopleButtons ? `
			<div class="meta-row">
				<span class="meta-label">People</span>
				<div class="meta-filter-chips">${peopleButtons}</div>
			</div>` : ''}
			${tagButtons ? `
			<div class="meta-row">
				<span class="meta-label">Tags</span>
				<div class="meta-filter-chips">${tagButtons}</div>
			</div>` : ''}
			${camParts ? `
			<div class="meta-row">
				<span class="meta-label">Camera & Lens</span>
				<div class="meta-val">${camParts}</div>
			</div>` : ''}
			${item.description ? `
			<div class="meta-row">
				<span class="meta-label">Description</span>
				<span class="meta-val pretty-text">${escapeHtml(item.description)}</span>
			</div>` : ''}
			${(item.width && item.height) ? `
			<div class="meta-row">
				<span class="meta-label">Dimensions</span>
				<span class="meta-val">${item.width} × ${item.height}</span>
			</div>` : ''}
			<div style="display: flex; gap: 0.5rem; margin-top: 0.5rem; flex-wrap: wrap;">
				${item.immichWebUrl ? `<a href="${escapeHtml(item.immichWebUrl)}" target="_blank" rel="noopener" class="btn btn-sm btn-primary" style="text-decoration: none;">Open in Immich ↗</a>` : ''}
				<a href="${escapeHtml(item.originalUrl)}" target="_blank" rel="noopener" class="btn btn-sm btn-secondary" style="text-decoration: none;">View Original File ↗</a>
			</div>
		</div>
	`;

	if (!dialog.open) dialog.showModal();
};

function setupDialogLightDismissFallback() {
	const assetDialog = document.getElementById('asset-dialog');
	if (assetDialog) {
		// Stop playing video when modal closes
		assetDialog.addEventListener('close', () => {
			const bodyEl = document.getElementById('asset-dialog-body');
			if (bodyEl) bodyEl.innerHTML = '';
		});
	}

	// Mandatory fallback for browsers without closedby="any" support
	if (!('closedBy' in HTMLDialogElement.prototype)) {
		const outside = (e, dialog) => {
			const r = dialog.getBoundingClientRect();
			return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
		};
		document.querySelectorAll('dialog[closedby="any"]').forEach(dialog => {
			let pressedOutside = false;
			dialog.addEventListener('pointerdown', (event) => {
				pressedOutside = outside(event, dialog);
			});
			dialog.addEventListener('pointerup', (event) => {
				if (pressedOutside && outside(event, dialog)) {
					dialog.close();
				}
			});
		});
	}
}

// ==========================================================================
// Bootstrap & Event Listeners
// ==========================================================================

async function bootstrapApp() {
	const urlParams = new URLSearchParams(window.location.search);
	const initialUser = urlParams.get('user') || '';
	const initialFilter = urlParams.get('filter') || '';
	const initialProfile = urlParams.get('profile') || '';
	const initialMode = urlParams.get('mode') || '';
	const initialSort = urlParams.get('sort') || '';
	const initialLimit = urlParams.get('limit') || '';
	const initialVideos = urlParams.get('videos');
	const initialArchived = urlParams.get('archived');
	const initialInvert = urlParams.get('invert') === '1';

	try {
		const resp = await fetch('/api/bootstrap' + (initialUser ? `?user=${encodeURIComponent(initialUser)}` : ''));
		const data = await resp.json();

		state.immichUrl = data.immichUrl || '';
		state.externalUrl = data.externalUrl || '';
		state.accounts = data.accounts || [];
		state.accountDetails = data.accountDetails || [];
		state.selectedUser = data.selectedUser || '';
		state.metadata = data.metadata || state.metadata;

		if (data.defaults) {
			state.defaults = {
				sampleSize: data.defaults.sampleSize || 24,
				searchMode: data.defaults.searchMode || 'random',
				includeVideos: data.defaults.includeVideos !== false,
				includeArchived: !!data.defaults.includeArchived
			};
			state.sampleSize = state.defaults.sampleSize;
			state.searchMode = state.defaults.searchMode;
			state.includeVideos = state.defaults.includeVideos;
			state.includeArchived = state.defaults.includeArchived;
		}

		updateConnectionBanner(data);
		populateAccountsSelector();
		await loadProfiles();

		if (initialProfile && state.profiles.some(p => p.id === initialProfile)) {
			applyProfile(initialProfile);
			return;
		}

		if (initialMode === 'random' || initialMode === 'metadata' || initialMode === 'smart') {
			state.searchMode = initialMode;
		}
		state.smartQuery = urlParams.get('q') || '';
		if (initialSort && initialSort.includes(':')) {
			const [field, dir] = initialSort.split(':');
			if (field) state.orderByField = field;
			if (dir === 'asc' || dir === 'desc') state.orderByDirection = dir;
		}
		if (initialLimit) {
			const parsedLimit = parseInt(initialLimit, 10);
			if (Number.isFinite(parsedLimit) && parsedLimit > 0 && parsedLimit <= 250) {
				state.sampleSize = parsedLimit;
			}
		}
		if (initialVideos === '0' || initialVideos === '1') {
			state.includeVideos = initialVideos === '1';
		}
		if (initialArchived === '0' || initialArchived === '1') {
			state.includeArchived = initialArchived === '1';
		}
		state.invertQuery = initialInvert;

		syncToolbarControls();

		// Initialize Rule Tree from ?filter= or default starter rule
		if (initialFilter && initialFilter.trim() !== '' && initialFilter.trim() !== '{}') {
			try {
				const parsed = JSON.parse(initialFilter);
				const group = astToRuleGroup(parsed);
				if (group) state.ruleTree = group;
			} catch (e) {
				console.warn('Invalid initial ?filter param:', e);
			}
		} else {
			state.ruleTree = {
				id: 'root',
				type: 'group',
				combiner: 'AND',
				children: [
					{ id: generateNodeId('r'), type: 'rule', field: 'people', operator: 'all', value: [] }
				]
			};
		}

		renderRuleTree();
		syncFromRuleTree();
	} catch (err) {
		const dot = document.getElementById('connection-dot');
		const lbl = document.getElementById('connection-label');
		if (dot) dot.className = 'status-dot error';
		if (lbl) lbl.textContent = 'Connection error';
	}
}

function updateConnectionBanner(data) {
	const dot = document.getElementById('connection-dot');
	const lbl = document.getElementById('connection-label');
	const banner = document.getElementById('global-warning-banner');

	if (data.configured) {
		if (dot) dot.className = 'status-dot connected';
		if (lbl) {
			try {
				const parsed = new URL(data.immichUrl);
				lbl.textContent = parsed.host;
			} catch (_) {
				lbl.textContent = data.immichUrl;
			}
		}
	} else {
		if (dot) dot.className = 'status-dot error';
		if (lbl) lbl.textContent = 'Not Configured';
	}

	if (banner) {
		if (data.warnings && data.warnings.length > 0) {
			banner.hidden = false;
			banner.textContent = '⚠️ ' + data.warnings.join(' | ');
		} else {
			banner.hidden = true;
		}
	}
}

function populateAccountsSelector() {
	const pillWrap = document.getElementById('account-identity-pill');
	const pillName = document.getElementById('account-identity-name');
	const dropdownWrap = document.getElementById('account-dropdown-wrap');
	const nativeSelect = document.getElementById('account-select');

	if (nativeSelect) {
		nativeSelect.innerHTML = `<option value="">All Accounts (${state.accounts.length})</option>` +
			state.accounts.map(u => `<option value="${escapeHtml(u)}" ${state.selectedUser === u ? 'selected' : ''}>@${escapeHtml(u)}</option>`).join('');
		nativeSelect.value = state.selectedUser || '';
	}

	if (state.accounts.length === 0) {
		if (pillWrap) pillWrap.hidden = true;
		if (dropdownWrap) dropdownWrap.hidden = true;
		return;
	}

	if (state.accounts.length === 1) {
		// Single account: show clean identity pill
		if (dropdownWrap) dropdownWrap.hidden = true;
		if (pillWrap) {
			pillWrap.hidden = false;
			const accName = state.accounts[0];
			if (pillName) pillName.textContent = `@${accName}`;
		}
		return;
	}

	// Multiple accounts: show interactive switcher
	if (pillWrap) pillWrap.hidden = true;
	if (dropdownWrap) {
		dropdownWrap.hidden = false;
		updateAccountSwitcherLabel();
		renderAccountMenu();
	}
}

function updateAccountSwitcherLabel() {
	const btnLabel = document.getElementById('account-btn-label');
	const btnIcon = document.getElementById('account-btn-icon');
	if (!btnLabel) return;

	if (state.selectedUser) {
		btnLabel.textContent = `@${state.selectedUser}`;
		if (btnIcon) btnIcon.textContent = '👤';
	} else {
		btnLabel.textContent = `All Accounts (${state.accounts.length})`;
		if (btnIcon) btnIcon.textContent = '👥';
	}
}

function renderAccountMenu() {
	const menuPopover = document.getElementById('account-menu-popover');
	if (!menuPopover) return;

	const healthMap = {};
	(state.accountDetails || []).forEach(a => { healthMap[a.name] = a.valid; });

	const isAllActive = !state.selectedUser;
	let itemsHtml = `
		<button type="button" class="account-menu-item ${isAllActive ? 'active' : ''}" data-select-account="" role="option" aria-selected="${isAllActive}">
			<span>👥 All Accounts (${state.accounts.length})</span>
			<span class="account-item-status ok" title="Queries all accounts in parallel"></span>
		</button>
		<hr style="border:0;border-top:1px solid var(--border-color);margin:0.25rem 0;">
	`;

	itemsHtml += state.accounts.map(acc => {
		const isActive = (state.selectedUser === acc);
		const isOk = healthMap[acc] !== false;
		return `
			<button type="button" class="account-menu-item ${isActive ? 'active' : ''}" data-select-account="${escapeHtml(acc)}" role="option" aria-selected="${isActive}">
				<span>👤 @${escapeHtml(acc)}</span>
				<span class="account-item-status ${isOk ? 'ok' : 'err'}" title="${isOk ? 'Active & authenticated' : 'Metadata query reported warnings/errors'}"></span>
			</button>
		`;
	}).join('');

	menuPopover.innerHTML = itemsHtml;
}

async function fetchMetadataForUser(user, forceRefresh = false) {
	const query = user ? `?user=${encodeURIComponent(user)}` : '';
	const endpoint = forceRefresh ? '/api/metadata/refresh' : '/api/metadata';
	const method = forceRefresh ? 'POST' : 'GET';
	try {
		const resp = await fetch(endpoint + query, { method });
		let data = {};
		try {
			data = await resp.json();
		} catch (_) {
			if (resp.ok !== false) throw _;
		}
		if (resp.ok === false) {
			return { ok: false, warnings: Array.isArray(data.warnings) ? data.warnings : [], error: data.error || `HTTP ${resp.status}` };
		}
		if (data.metadata) state.metadata = data.metadata;
		if (data.accountHealth) {
			const healthMap = {};
			(state.accountDetails || []).forEach(a => { healthMap[a.name] = a.valid; });
			Object.keys(data.accountHealth).forEach(k => { healthMap[k] = data.accountHealth[k]; });
			const names = state.accounts.length > 0 ? state.accounts : Object.keys(healthMap);
			state.accountDetails = names.map(name => ({
				name,
				valid: healthMap[name] !== false
			}));
			renderAccountMenu();
		}
		const banner = document.getElementById('global-warning-banner');
		if (banner) {
			if (data.warnings && data.warnings.length > 0) {
				banner.hidden = false;
				banner.textContent = '⚠️ ' + data.warnings.join(' | ');
			} else {
				banner.hidden = true;
			}
		}
		renderRuleTree();
		return { ok: true, warnings: Array.isArray(data.warnings) ? data.warnings : [] };
	} catch (e) {
		console.warn('Metadata fetch failed:', e);
		return { ok: false, warnings: [], error: e && e.message ? e.message : 'Metadata fetch failed' };
	}
}

async function refreshMetadataAndResults() {
	if (isRefreshingAll) return null;
	isRefreshingAll = true;

	const refreshBtn = document.getElementById('btn-refresh-meta');
	const origHtml = refreshBtn ? refreshBtn.innerHTML : '';
	if (refreshBtn) {
		refreshBtn.disabled = true;
		refreshBtn.innerHTML = '<span>↻ Refreshing...</span>';
	}

	try {
		const metaResult = await fetchMetadataForUser(state.selectedUser, true);
		const compiled = compileRuleTree(state.ruleTree, { invert: state.invertQuery });
		state.lastCompileContradiction = compiled.isContradiction;
		state.lastCompileWarnings = compiled.warnings;
		const searchResult = await runLiveSearch(JSON.stringify(compiled.ast));

		if (!metaResult.ok || (!searchResult.ok && !searchResult.aborted)) {
			showToast('Refresh failed — check connection or warnings', 'error');
		} else if (searchResult.skipped) {
			if (metaResult.warnings.length > 0) {
				showToast('Metadata refreshed (with warnings)', 'warning');
			} else {
				showToast('Metadata refreshed', 'success');
			}
		} else if (metaResult.warnings.length > 0) {
			showToast('Refreshed metadata & results (with warnings)', 'warning');
		} else {
			showToast('Refreshed metadata & search results', 'success');
		}

		return { metaResult, searchResult };
	} finally {
		isRefreshingAll = false;
		if (refreshBtn) {
			refreshBtn.disabled = false;
			refreshBtn.innerHTML = origHtml;
		}
	}
}

window.selectAccount = async function(accountName) {
	state.selectedUser = accountName || '';
	const nativeSelect = document.getElementById('account-select');
	if (nativeSelect) nativeSelect.value = state.selectedUser;

	updateAccountSwitcherLabel();
	renderAccountMenu();
	closeAccountMenu();

	const url = new URL(window.location);
	if (state.selectedUser) {
		url.searchParams.set('user', state.selectedUser);
	} else {
		url.searchParams.delete('user');
	}
	window.history.replaceState({}, '', url);

	await fetchMetadataForUser(state.selectedUser, false);
	syncFromRuleTree();
};

window.filterByAccount = function(accountName) {
	selectAccount(accountName);
};

function toggleAccountMenu() {
	const popover = document.getElementById('account-menu-popover');
	const btn = document.getElementById('account-switcher-btn');
	if (!popover || !btn) return;
	const isExpanded = btn.getAttribute('aria-expanded') === 'true';
	if (isExpanded) {
		closeAccountMenu();
	} else {
		popover.hidden = false;
		btn.setAttribute('aria-expanded', 'true');
	}
}

function closeAccountMenu() {
	const popover = document.getElementById('account-menu-popover');
	const btn = document.getElementById('account-switcher-btn');
	if (popover) popover.hidden = true;
	if (btn) btn.setAttribute('aria-expanded', 'false');
}

function openConnectionDialog() {
	const dialog = document.getElementById('connection-dialog');
	if (!dialog) return;

	const urlEl = document.getElementById('dialog-server-url');
	const extRow = document.getElementById('dialog-ext-url-row');
	const extUrlEl = document.getElementById('dialog-ext-url');
	const statusEl = document.getElementById('dialog-server-status');
	const countEl = document.getElementById('dialog-accounts-count');
	const listEl = document.getElementById('dialog-accounts-list');

	if (urlEl) urlEl.textContent = state.immichUrl || 'Not configured';
	if (extRow && extUrlEl) {
		if (state.externalUrl && state.externalUrl !== state.immichUrl) {
			extRow.hidden = false;
			extUrlEl.textContent = state.externalUrl;
		} else {
			extRow.hidden = true;
		}
	}

	if (statusEl) {
		statusEl.innerHTML = state.immichUrl
			? '<span class="status-dot connected" style="display:inline-block;margin-right:6px;"></span> Connected'
			: '<span class="status-dot error" style="display:inline-block;margin-right:6px;"></span> Not configured';
	}

	if (countEl) countEl.textContent = state.accounts.length;

	if (listEl) {
		if (state.accounts.length === 0) {
			listEl.innerHTML = '<div style="font-size:0.82rem;color:var(--text-muted);padding:0.5rem;">No accounts configured. Define <code>accounts:</code> in <code>config.yaml</code>.</div>';
		} else {
			const healthMap = {};
			(state.accountDetails || []).forEach(a => { healthMap[a.name] = a.valid; });

			listEl.innerHTML = state.accounts.map(acc => {
				const isOk = healthMap[acc] !== false;
				const isSelected = (state.selectedUser === acc);
				return `
					<div class="connection-account-row">
						<div class="connection-account-name">
							<span>👤</span>
							<span>@${escapeHtml(acc)}</span>
							${isSelected ? '<span class="badge-pill badge-rating" style="font-size:0.68rem;">ACTIVE</span>' : ''}
						</div>
						<span class="connection-account-status ${isOk ? 'ok' : 'err'}">
							<span class="status-dot ${isOk ? 'connected' : 'error'}"></span>
							${isOk ? 'Authenticated' : 'Warning/Error'}
						</span>
					</div>
				`;
			}).join('');
		}
	}

	dialog.showModal();
}

function syncToolbarControls() {
	const vidToggle = document.getElementById('toggle-include-videos');
	if (vidToggle) vidToggle.checked = state.includeVideos;

	const archToggle = document.getElementById('toggle-include-archived');
	if (archToggle) archToggle.checked = state.includeArchived;

	document.querySelectorAll('.seg-btn[data-search-mode], .mode-toggle-btn[data-search-mode]').forEach(btn => {
		const isActive = btn.dataset.searchMode === state.searchMode;
		btn.classList.toggle('active', isActive);
		btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
	});

	const randomPanel = document.getElementById('random-mode-panel');
	const sortedPanel = document.getElementById('sorted-mode-panel');
	const smartPanel = document.getElementById('smart-mode-panel');
	if (randomPanel) randomPanel.hidden = (state.searchMode !== 'random');
	if (sortedPanel) sortedPanel.hidden = (state.searchMode !== 'metadata');
	if (smartPanel) smartPanel.hidden = (state.searchMode !== 'smart');
	const smartInput = document.getElementById('smart-query-input');
	if (smartInput && smartInput.value !== state.smartQuery) smartInput.value = state.smartQuery;

	const sortSelect = document.getElementById('metadata-sort-select');
	if (sortSelect && state.orderByField) {
		sortSelect.value = `${state.orderByField}:${state.orderByDirection}`;
	}

	document.querySelectorAll('.limit-pill').forEach(btn => {
		btn.classList.toggle('active', parseInt(btn.dataset.limit, 10) === state.sampleSize);
	});
}

function applyJsonEditorToTree() {
	const editor = document.getElementById('filter-json-editor');
	if (!editor) return;
	const text = (editor.value || '').trim();

	if (!text || text === '{}') {
		state.invertQuery = false;
		state.ruleTree = { id: 'root', type: 'group', combiner: 'AND', children: [] };
		renderRuleTree();
		syncFromRuleTree();
		return;
	}

	try {
		const parsed = JSON.parse(text);
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			setJsonSyncStatus('error', '⚠️ Filter must be a JSON object {...}');
			return;
		}
		const targetAst = (parsed.filter && typeof parsed.filter === 'object') ? parsed.filter : parsed;
		const group = astToRuleGroup(targetAst);
		state.invertQuery = false;
		state.ruleTree = group || { id: 'root', type: 'group', combiner: 'AND', children: [] };
		renderRuleTree();
		syncFromRuleTree({ skipFilterEditor: false });
		setJsonSyncStatus('valid', '✓ Applied to Tree');
	} catch (err) {
		setJsonSyncStatus('error', '⚠️ ' + err.message);
	}
}

// ==========================================================================
// Search Profiles
// ==========================================================================

async function loadProfiles() {
	let serverProfiles = [];
	let serverProfilesLoaded = false;
	try {
		const resp = await fetch('/api/profiles');
		if (resp.ok) {
			const data = await resp.json();
			if (Array.isArray(data.profiles)) {
				serverProfiles = data.profiles;
				serverProfilesLoaded = true;
			}
		}
	} catch (err) {
		console.warn('Could not fetch profiles from server, falling back to localStorage:', err);
	}

	let localProfiles = [];
	try {
		const stored = localStorage.getItem('immich_search_profiles');
		if (stored) {
			localProfiles = JSON.parse(stored);
		}
	} catch (e) {}

	const serverProfileIds = new Set(serverProfiles.map(profile => profile && profile.id).filter(Boolean));
	const profileMap = new Map();
	for (const p of localProfiles) {
		if (!p || !p.id) continue;
		if (serverProfilesLoaded && p.deletePending && !serverProfileIds.has(p.id)) continue;
		if (serverProfilesLoaded && p.serverBacked && !p.pendingSync && !serverProfileIds.has(p.id)) continue;
		const localProfile = { ...p };
		if (serverProfileIds.has(p.id)) delete localProfile.deletePending;
		profileMap.set(p.id, localProfile);
	}
	for (const p of serverProfiles) {
		if (!p || !p.id) continue;
		const serverProfile = { ...p, serverBacked: true };
		const localProfile = profileMap.get(p.id);
		if (!localProfile || !localProfile.pendingSync || !isLocalPendingProfileNewer(localProfile, serverProfile)) {
			profileMap.set(p.id, serverProfile);
		} else {
			localProfile.serverBacked = true;
		}
	}

	state.profiles = Array.from(profileMap.values());
	if (serverProfilesLoaded) {
		saveProfilesToLocalStorage(state.profiles);
	}
	savedProfileSnapshots.clear();
	for (const profile of state.profiles) {
		savedProfileSnapshots.set(profile.id, JSON.stringify(profile));
	}
	renderProfilesDropdown();
}

function isLocalPendingProfileNewer(localProfile, serverProfile) {
	const profileFields = [
		'id', 'name', 'isDefault', 'filterJson', 'ruleTree', 'history', 'historyIndex',
		'searchMode', 'smartQuery', 'user', 'limit', 'orderByField', 'orderByDirection',
		'includeVideos', 'includeArchived', 'invertQuery'
	];
	const hasSameSavedData = profileFields.every(field =>
		JSON.stringify(localProfile[field]) === JSON.stringify(serverProfile[field])
	);
	if (hasSameSavedData) return false;

	const localUpdatedAt = Date.parse(localProfile.updatedAt || '');
	const serverUpdatedAt = Date.parse(serverProfile.updatedAt || '');
	if (!Number.isFinite(localUpdatedAt) || !Number.isFinite(serverUpdatedAt)) return true;
	return localUpdatedAt >= serverUpdatedAt;
}

function getActiveProfile() {
	if (!state.activeProfileId) return null;
	return state.profiles.find(item => item.id === state.activeProfileId) || null;
}

function renderProfilesDropdown() {
	const selectEl = document.getElementById('profile-select');
	const exportBtn = document.getElementById('btn-export-profiles');
	if (!selectEl) return;

	selectEl.innerHTML = '<option value="">Custom Filter</option>';
	for (const p of state.profiles) {
		const opt = document.createElement('option');
		opt.value = p.id;
		const dirtyPrefix = (p.id === state.activeProfileId && isProfileDirty(p.id)) ? '• ' : '';
		opt.textContent = `${dirtyPrefix}📁 ${p.name}`;
		selectEl.appendChild(opt);
	}

	selectEl.value = state.activeProfileId || '';
	if (exportBtn) {
		exportBtn.hidden = state.profiles.length === 0;
	}
	updateProfileActionLabels();
}

function handleExportProfiles() {
	if (!state.profiles.length) return;
	const clean = state.profiles.map(p => {
		const copy = { ...p };
		delete copy.serverBacked;
		delete copy.pendingSync;
		delete copy.deletePending;
		return copy;
	});
	const blob = new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = 'immich-filter-profiles.json';
	document.body.appendChild(a);
	a.click();
	a.remove();
	URL.revokeObjectURL(url);
	setProfileHistoryStatus(`Exported ${clean.length} profile(s).`);
}

async function handleImportProfilesFile(file) {
	if (!file) return;
	let parsed;
	try {
		parsed = JSON.parse(await file.text());
	} catch (err) {
		setProfileHistoryStatus(`Could not parse profiles file: ${err.message}`, true);
		return;
	}
	const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.profiles) ? parsed.profiles : null);
	if (!list || list.length === 0) {
		setProfileHistoryStatus('Selected file does not contain any profiles.', true);
		return;
	}
	const valid = list.filter(p => p && typeof p === 'object' && typeof p.name === 'string' && p.name.trim() !== '');
	if (valid.length === 0) {
		setProfileHistoryStatus('No valid profiles (each entry needs a name).', true);
		return;
	}

	let importedCount = valid.length;
	let savedToServer = false;
	try {
		const resp = await fetch('/api/profiles/import', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ profiles: valid })
		});
		if (!resp.ok) {
			const errData = await resp.json().catch(() => ({}));
			throw new Error(errData.error || `Import failed (${resp.status})`);
		}
		const data = await resp.json();
		if (Array.isArray(data.profiles)) {
			state.profiles = data.profiles.map(p => ({ ...p, serverBacked: true }));
			importedCount = data.imported || valid.length;
			savedToServer = true;
		}
	} catch (err) {
		console.warn('Server profile import failed, saving locally:', err);
		const map = new Map(state.profiles.map(p => [p.id, p]));
		const nowIso = new Date().toISOString();
		valid.forEach((p, idx) => {
			const id = (p.id && String(p.id).trim()) || ('prof_' + (Date.now() + idx));
			map.set(id, { ...p, id, name: p.name.trim(), updatedAt: p.updatedAt || nowIso, pendingSync: true });
		});
		state.profiles = Array.from(map.values());
	}

	saveProfilesToLocalStorage(state.profiles);
	savedProfileSnapshots.clear();
	for (const p of state.profiles) {
		savedProfileSnapshots.set(p.id, JSON.stringify(p));
	}
	renderProfilesDropdown();
	setProfileHistoryStatus(
		savedToServer
			? `Imported ${importedCount} profile(s) to server storage.`
			: `Imported ${importedCount} profile(s) locally (server sync pending).`,
		!savedToServer
	);
}

function updateProfileActionLabels() {
	const saveButton = document.getElementById('btn-save-profile');
	const discardButton = document.getElementById('btn-discard-profile');
	const renameButton = document.getElementById('btn-rename-profile');
	const deleteButton = document.getElementById('btn-delete-profile');
	const profile = getActiveProfile();
	const hasActiveProfile = !!profile;
	const hasUnsavedChanges = hasActiveProfile && isProfileDirty(profile.id);
	const needsServerSync = hasActiveProfile && !!profile.pendingSync;

	if (discardButton) {
		discardButton.hidden = !hasUnsavedChanges;
	}
	if (renameButton) {
		renameButton.hidden = !hasActiveProfile;
	}
	if (deleteButton) {
		deleteButton.hidden = !hasActiveProfile;
	}

	const selectEl = document.getElementById('profile-select');
	if (selectEl && hasActiveProfile && profile) {
		const activeOpt = Array.from(selectEl.options).find(opt => opt.value === state.activeProfileId);
		if (activeOpt) {
			activeOpt.textContent = `${hasUnsavedChanges ? '• ' : ''}📁 ${profile.name}`;
		}
	}

	if (!saveButton) return;
	saveButton.hidden = hasActiveProfile && !hasUnsavedChanges && !needsServerSync;
	saveButton.classList.toggle('btn-unsaved', hasUnsavedChanges);
	saveButton.innerHTML = hasActiveProfile
		? (hasUnsavedChanges ? '<span>💾 Save Changes</span>' : '<span>↥ Sync to Server</span>')
		: '<span>💾 Save as Profile</span>';
	saveButton.title = hasActiveProfile
		? (hasUnsavedChanges
			? 'Save the current filter and settings to this profile (Ctrl+S)'
			: 'Sync this browser-saved profile to the server')
		: 'Save the current filter as a new profile (Ctrl+S)';
}

function getProfileSnapshot() {
	const compiled = compileRuleTree(state.ruleTree, { invert: state.invertQuery });
	return {
		filterJson: JSON.stringify(compiled.ast),
		ruleTree: JSON.parse(JSON.stringify(state.ruleTree)),
		searchMode: state.searchMode,
		smartQuery: state.smartQuery,
		user: state.selectedUser,
		limit: state.sampleSize,
		orderByField: state.orderByField,
		orderByDirection: state.orderByDirection,
		includeVideos: state.includeVideos,
		includeArchived: state.includeArchived,
		invertQuery: state.invertQuery
	};
}

function getHistoryTreeNodes(tree) {
	const nodes = { rules: new Map(), groups: new Map(), parents: new Map() };
	function visit(node, parentId) {
		if (!node) return;
		if (node.id) nodes.parents.set(node.id, parentId || '');
		if (node.type === 'group') {
			if (node.id) nodes.groups.set(node.id, node);
			(node.children || []).forEach(child => visit(child, node.id));
		} else if (node.type === 'rule' && node.id) {
			nodes.rules.set(node.id, node);
		}
	}
	visit(tree, '');
	return nodes;
}

function getHistoryFieldLabel(field) {
	if (field === 'raw') return 'Custom filter';
	const definition = FIELD_DEFINITIONS.find(item => item.value === field);
	return definition ? definition.label.replace(/^\S+\s*/, '') : String(field || 'Unknown field').replace(/_/g, ' ');
}

function getHistoryRuleValue(rule, includeMetadata = false) {
	if (rule.operator === 'isNull' || rule.operator === 'isNotNull') {
		return '';
	}
	if (rule.field === 'date' || rule.field === 'created_date') {
		if (rule.operator === 'between') {
			return [rule.dateAfter, rule.dateBefore].filter(Boolean).join(' to ');
		}
		if (rule.operator === 'before') {
			return rule.dateBefore || '';
		}
		return rule.dateAfter || '';
	}
	if (rule.field === 'file_size') {
		return (rule.value === '' || rule.value === null || rule.value === undefined) ? '' : `${rule.value} ${rule.sizeUnit || 'MB'}`;
	}
	if (Array.isArray(rule.value)) {
		if (!rule.value.length) return '';
		const definition = FIELD_DEFINITIONS.find(item => item.value === rule.field);
		const isIDList = definition && definition.type === 'multi-id';
		if (isIDList && !includeMetadata) return `${rule.value.length} selected`;
		const options = isIDList ? getFieldOptionsList(rule.field) : [];
		const values = rule.value.map(value => {
			if (!isIDList) return String(value);
			const option = options.find(item => item.value === value);
			return option ? option.label : '';
		});
		const missingCount = values.filter(value => !value).length;
		const availableValues = values.filter(Boolean);
		if (isIDList && missingCount) {
			if (!availableValues.length) return `${rule.value.length} selected`;
			availableValues.push(`${missingCount} other selected`);
		}
		const shownValues = availableValues.slice(0, 2);
		if (availableValues.length > 2) shownValues.push(`+${availableValues.length - 2} more`);
		return shownValues.join(', ');
	}
	if (['favorite', 'has_people', 'has_albums', 'has_tags', 'media_type', 'visibility'].includes(rule.field)) {
		return '';
	}
	return rule.value === null || rule.value === undefined ? '' : String(rule.value);
}

function getHistoryRuleCondition(rule, includeMetadata = false) {
	if (rule.field === 'raw') return `${rule.rawKey} = ${JSON.stringify(rule.rawValue)}`;
	if (rule.operator === 'isNull') return rule.field === 'rating' ? 'is unrated (null)' : 'is empty / unknown';
	if (rule.operator === 'isNotNull') return rule.field === 'rating' ? 'is rated (not null)' : 'is not empty';
	const value = getHistoryRuleValue(rule, includeMetadata);
	const isSelfDescribing = ['favorite', 'has_people', 'has_albums', 'has_tags', 'media_type', 'visibility'].includes(rule.field);
	if (!value && !isSelfDescribing) return '';
	if (rule.field === 'people') {
		const operator = { all: 'includes all of', any: 'includes any of', none: 'includes none of' }[rule.operator];
		return [operator, value].filter(Boolean).join(' ');
	}
	if (['albums', 'tags'].includes(rule.field)) {
		const operator = { any: 'is in any of', all: 'is in all of', none: 'is in none of' }[rule.operator];
		return [operator, value].filter(Boolean).join(' ');
	}
	if (['favorite', 'has_people', 'has_albums', 'has_tags'].includes(rule.field)) {
		return rule.operator === 'false' || rule.value === false ? 'is false' : 'is true';
	}
	if (rule.field === 'media_type') {
		return { IMAGE: 'Photos only', VIDEO: 'Videos only', MOTION: 'Motion / Live Photos' }[rule.operator] || '';
	}
	if (rule.field === 'visibility') {
		return { timeline: 'In timeline', archive: 'Archived', hidden: 'Hidden', locked: 'Locked' }[rule.operator] || '';
	}
	const operators = {
		in: 'is one of', notIn: 'is not one of', eq: 'equals',
		gte: 'is at least', lte: 'is at most',
		after: 'is on or after', before: 'is on or before', between: 'is between',
		all: 'contains all of', any: 'contains any of', none: 'contains none of',
		like: 'contains', notLike: 'does not contain', startsWith: 'starts with',
		endsWith: 'ends with', matches: 'matches'
	};
	const operator = operators[rule.operator] || rule.operator || '';
	return [operator, value].filter(Boolean).join(' ');
}

function describeHistoryRule(rule, includeMetadata = false) {
	const field = getHistoryFieldLabel(rule.field);
	const condition = getHistoryRuleCondition(rule, includeMetadata);
	return `${field}: ${condition || field}`;
}

function summarizeHistoryRules(rules, includeMetadata = false) {
	const summaries = rules.slice(0, 3).map(rule => describeHistoryRule(rule, includeMetadata));
	if (rules.length > summaries.length) summaries.push(`+${rules.length - summaries.length} more`);
	return summaries.join('; ');
}

function getHistoryFilterChange(previousTree, nextTree, includeMetadata = false) {
	const previous = getHistoryTreeNodes(previousTree);
	const next = getHistoryTreeNodes(nextTree);
	let added = [...next.rules.values()].filter(rule => !previous.rules.has(rule.id));
	let removed = [...previous.rules.values()].filter(rule => !next.rules.has(rule.id));
	const changed = [...next.rules.values()].filter(rule => {
		const oldRule = previous.rules.get(rule.id);
		if (!oldRule) return false;
		const { id: _oldID, ...oldValues } = oldRule;
		const { id: _newID, ...newValues } = rule;
		return JSON.stringify(oldValues) !== JSON.stringify(newValues);
	});
	const groupChanges = [...next.groups.values()].filter(group => {
		const oldGroup = previous.groups.get(group.id);
		return oldGroup && (oldGroup.combiner || 'AND') !== (group.combiner || 'AND');
	});

	if (added.length > 0 && removed.length > 0) {
		const ruleSignature = r => JSON.stringify([r.field, r.operator, r.value, r.dateAfter || '', r.dateBefore || '', r.sizeUnit || '', r.rawKey || '', r.rawValue === undefined ? null : r.rawValue]);
		const removedRemaining = [...removed];
		const filteredAdded = [];
		for (const r of added) {
			const sig = ruleSignature(r);
			const matchIdx = removedRemaining.findIndex(rem => ruleSignature(rem) === sig);
			if (matchIdx >= 0) {
				removedRemaining.splice(matchIdx, 1);
			} else {
				filteredAdded.push(r);
			}
		}
		added = filteredAdded;
		removed = removedRemaining;
	}

	if (added.length === 1 && !removed.length && !changed.length && !groupChanges.length) {
		const rule = added[0];
		return {
			label: `Added ${getHistoryFieldLabel(rule.field)} filter`,
			detail: getHistoryRuleCondition(rule, includeMetadata)
		};
	}
	if (removed.length === 1 && !added.length && !changed.length && !groupChanges.length) {
		const rule = removed[0];
		return {
			label: `Removed ${getHistoryFieldLabel(rule.field)} filter`,
			detail: getHistoryRuleCondition(rule, includeMetadata)
		};
	}
	if (changed.length === 1 && !added.length && !removed.length && !groupChanges.length) {
		const oldRule = previous.rules.get(changed[0].id);
		const newRule = changed[0];
		const newField = getHistoryFieldLabel(newRule.field);
		if (oldRule.field !== newRule.field) {
			return {
				label: 'Changed filter field',
				detail: `${describeHistoryRule(oldRule, includeMetadata)} → ${describeHistoryRule(newRule, includeMetadata)}`
			};
		}
		if (oldRule.operator !== newRule.operator) {
			return {
				label: `Changed ${newField} condition`,
				detail: `${getHistoryRuleCondition(oldRule, includeMetadata)} → ${getHistoryRuleCondition(newRule, includeMetadata)}`
			};
		}
		return {
			label: `Changed ${newField} values`,
			detail: `${getHistoryRuleValue(oldRule, includeMetadata) || 'Empty'} → ${getHistoryRuleValue(newRule, includeMetadata) || 'Empty'}`
		};
	}

	const details = [];
	const movedRules = [...next.rules.values()].filter(rule =>
		previous.rules.has(rule.id) && previous.parents.get(rule.id) !== next.parents.get(rule.id));
	const createdGroups = [...next.groups.keys()].filter(id => !previous.groups.has(id)).length;
	const removedGroups = [...previous.groups.keys()].filter(id => !next.groups.has(id)).length;

	if (groupChanges.length === 1 && !added.length && !removed.length && !changed.length && !movedRules.length && !createdGroups && !removedGroups) {
		const group = groupChanges[0];
		const oldGroup = previous.groups.get(group.id);
		return {
			label: 'Changed filter logic',
			detail: `${(oldGroup.combiner || 'AND').toUpperCase()} → ${(group.combiner || 'AND').toUpperCase()}`
		};
	}

	if (!added.length && !removed.length && !changed.length) {
		const structure = [];
		if (movedRules.length) structure.push(`Moved ${summarizeHistoryRules(movedRules, includeMetadata)}`);
		if (createdGroups) structure.push(`${createdGroups} subgroup${createdGroups === 1 ? '' : 's'} created`);
		if (removedGroups) structure.push(`${removedGroups} subgroup${removedGroups === 1 ? '' : 's'} removed`);
		if (structure.length) {
			return {
				label: createdGroups && !removedGroups ? 'Grouped conditions' : (removedGroups && !createdGroups ? 'Ungrouped conditions' : 'Moved conditions'),
				detail: structure.join('; ')
			};
		}
	}
	if (added.length) details.push(`Added: ${summarizeHistoryRules(added, includeMetadata)}`);
	if (removed.length) details.push(`Removed: ${summarizeHistoryRules(removed, includeMetadata)}`);
	if (changed.length) details.push(`Changed: ${summarizeHistoryRules(changed, includeMetadata)}`);
	if (groupChanges.length) details.push(`${groupChanges.length} group logic change${groupChanges.length === 1 ? '' : 's'}`);
	return {
		label: 'Updated filters',
		detail: details.join('; ') || 'Filter structure changed'
	};
}

function getHistoryDescription(previous, next, includeMetadata = false) {
	if (JSON.stringify(previous.ruleTree) !== JSON.stringify(next.ruleTree)) {
		return getHistoryFilterChange(previous.ruleTree, next.ruleTree, includeMetadata);
	}
	if (!!previous.invertQuery !== !!next.invertQuery) {
		return {
			label: next.invertQuery ? 'Inverted query' : 'Removed query inversion',
			detail: next.invertQuery ? 'Showing assets that do not match the rule tree' : 'Showing assets matching the rule tree'
		};
	}
	if (previous.searchMode !== next.searchMode) {
		const modes = { random: 'Random sample', metadata: 'Sorted timeline', smart: 'Smart search' };
		return { label: 'Changed search mode', detail: `${modes[previous.searchMode] || previous.searchMode} → ${modes[next.searchMode] || next.searchMode}` };
	}
	if ((previous.smartQuery || '') !== (next.smartQuery || '')) {
		return { label: 'Changed smart search phrase', detail: `"${previous.smartQuery || ''}" → "${next.smartQuery || ''}"` };
	}
	if (previous.user !== next.user) {
		return { label: 'Changed target account', detail: `${previous.user || 'All accounts'} → ${next.user || 'All accounts'}` };
	}
	if (previous.orderByField !== next.orderByField || previous.orderByDirection !== next.orderByDirection) {
		return { label: 'Changed sort order', detail: `${previous.orderByField} (${previous.orderByDirection}) → ${next.orderByField} (${next.orderByDirection})` };
	}
	if (previous.limit !== next.limit) {
		return { label: 'Changed display limit', detail: `${previous.limit} → ${next.limit} assets` };
	}
	if (previous.includeVideos !== next.includeVideos || previous.includeArchived !== next.includeArchived) {
		const options = snapshot => [
			snapshot.includeVideos ? 'Videos included' : 'Videos excluded',
			snapshot.includeArchived ? 'Archived included' : 'Archived excluded'
		].join(', ');
		return { label: 'Changed media options', detail: `${options(previous)} → ${options(next)}` };
	}
	return { label: 'Updated profile', detail: '' };
}

function getProfileHistoryEntryDescription(history, index) {
	const entry = history[index];
	const previous = history[index - 1];
	if (entry.detail !== undefined) {
		return { label: entry.label || 'Updated profile', detail: entry.detail };
	}
	if (previous && previous.snapshot && entry.snapshot) {
		return getHistoryDescription(previous.snapshot, entry.snapshot, true);
	}
	return { label: entry.label || 'Updated profile', detail: '' };
}

function setProfileHistoryStatus(message, failed = false) {
	const status = document.getElementById('profile-history-status');
	if (!status) return;
	status.textContent = message;
	status.classList.toggle('error', failed);
}

function getActiveHistoryContext() {
	if (state.activeProfileId) {
		const profile = state.profiles.find(p => p.id === state.activeProfileId);
		if (profile) {
			return { isProfile: true, target: profile };
		}
	}
	return { isProfile: false, target: customHistory };
}

function renderProfileHistory() {
	const list = document.getElementById('profile-history-list');
	const undoButton = document.getElementById('btn-undo-profile');
	const redoButton = document.getElementById('btn-redo-profile');
	const countBadge = document.getElementById('profile-history-count');
	const ctx = getActiveHistoryContext();
	const target = ctx.target;
	const history = ctx.isProfile ? target.history : target.entries;
	const rawIndex = ctx.isProfile ? target.historyIndex : target.index;
	if (!list || !undoButton || !redoButton) return;

	list.replaceChildren();
	if (!Array.isArray(history) || history.length === 0) {
		undoButton.disabled = true;
		redoButton.disabled = true;
		if (countBadge) countBadge.textContent = '0';
		setProfileHistoryStatus(ctx.isProfile ? 'Select a saved profile to track changes.' : 'Edit filters to track session changes, or select a profile.');
		return;
	}

	if (countBadge) countBadge.textContent = String(history.length);
	const historyIndex = Math.max(0, Math.min(rawIndex || 0, history.length - 1));
	undoButton.disabled = historyIndex <= 0;
	redoButton.disabled = historyIndex >= history.length - 1;
	for (let i = history.length - 1; i >= 0; i--) {
		const entry = history[i];
		const item = document.createElement('li');
		const button = document.createElement('button');
		const label = document.createElement('span');
		const detail = document.createElement('span');
		const time = document.createElement('time');
		const description = getProfileHistoryEntryDescription(history, i);
		button.type = 'button';
		button.className = 'profile-history-entry' + (i === historyIndex ? ' active' : '');
		button.setAttribute('aria-current', i === historyIndex ? 'true' : 'false');
		label.className = 'profile-history-label';
		label.textContent = description.label;
		detail.className = 'profile-history-detail';
		detail.textContent = description.detail;
		detail.hidden = !description.detail;
		button.title = description.detail ? `${description.label}: ${description.detail}` : description.label;
		const date = new Date(entry.timestamp);
		time.textContent = Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
		button.append(label, detail, time);
		button.addEventListener('click', () => restoreProfileHistory(i));
		item.appendChild(button);
		list.appendChild(item);
	}
}

function isProfileDirty(profileId) {
	const profile = state.profiles.find(item => item.id === profileId);
	if (!profile) return false;
	const savedSnapshot = savedProfileSnapshots.get(profileId);
	return savedSnapshot === undefined || JSON.stringify(profile) !== savedSnapshot;
}

function isActiveProfileDirty() {
	return !!state.activeProfileId && isProfileDirty(state.activeProfileId);
}

function saveProfilesToLocalStorage(profiles = state.profiles) {
	try {
		localStorage.setItem('immich_search_profiles', JSON.stringify(profiles));
		return true;
	} catch (err) {
		console.warn('Could not save profiles to local storage:', err);
		return false;
	}
}

function getSavedProfilesForStorage(overrideProfile = null) {
	return state.profiles.map(profile => {
		if (overrideProfile && profile.id === overrideProfile.id) {
			return overrideProfile;
		}
		const savedSnapshot = savedProfileSnapshots.get(profile.id);
		if (savedSnapshot !== undefined) {
			return JSON.parse(savedSnapshot);
		}
		return profile;
	});
}

function applyRenamedProfileState(profileId, savedCopy) {
	const profileIndex = state.profiles.findIndex(item => item.id === profileId);
	if (profileIndex < 0) return false;

	const wasDirty = isProfileDirty(profileId);
	const nextSnapshotStr = JSON.stringify(savedCopy);
	savedProfileSnapshots.set(profileId, nextSnapshotStr);

	if (!wasDirty) {
		state.profiles[profileIndex] = JSON.parse(nextSnapshotStr);
		return true;
	}

	const live = state.profiles[profileIndex];
	live.name = savedCopy.name;
	live.updatedAt = savedCopy.updatedAt;
	if (savedCopy.serverBacked) live.serverBacked = true;
	else delete live.serverBacked;
	if (savedCopy.pendingSync) live.pendingSync = true;
	else delete live.pendingSync;
	return true;
}

function replaceProfileWithSavedSnapshot(profileId) {
	const savedSnapshot = savedProfileSnapshots.get(profileId);
	const profileIndex = state.profiles.findIndex(item => item.id === profileId);
	if (savedSnapshot === undefined || profileIndex < 0) return false;
	state.profiles[profileIndex] = JSON.parse(savedSnapshot);
	return true;
}

function discardActiveProfileChanges() {
	const profileId = state.activeProfileId;
	if (!replaceProfileWithSavedSnapshot(profileId)) {
		state.profiles = state.profiles.filter(item => item.id !== profileId);
		savedProfileSnapshots.delete(profileId);
		state.activeProfileId = '';
		renderProfilesDropdown();
		renderProfileHistory();
		return true;
	}
	applyProfile(profileId);
	return true;
}

async function saveActiveProfile() {
	const profile = state.profiles.find(item => item.id === state.activeProfileId);
	if (!profile) return false;

	const saveButton = document.getElementById('btn-save-profile');
	if (saveButton) saveButton.disabled = true;
	setProfileHistoryStatus('Saving profile changes…');

	const previousUpdatedAt = profile.updatedAt;
	profile.updatedAt = new Date().toISOString();
	let savedToServer = false;
	try {
		const response = await fetch('/api/profiles', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(profile)
		});
		if (!response.ok) throw new Error(`Profile save failed (${response.status})`);
		const data = await response.json();
		if (data.profile && data.profile.updatedAt) {
			profile.updatedAt = data.profile.updatedAt;
		}
		savedToServer = true;
	} catch (err) {
		console.warn('Could not save profile to server:', err);
	}

	const wasPendingSync = profile.pendingSync;
	if (savedToServer) {
		delete profile.pendingSync;
		profile.serverBacked = true;
	} else {
		profile.pendingSync = true;
	}
	const savedLocally = saveProfilesToLocalStorage();
	if (!savedToServer && !savedLocally) {
		if (wasPendingSync === undefined) delete profile.pendingSync;
		else profile.pendingSync = wasPendingSync;
		profile.updatedAt = previousUpdatedAt;
		if (saveButton) saveButton.disabled = false;
		updateProfileActionLabels();
		setProfileHistoryStatus('Could not save changes. Check the server or browser storage and try again.', true);
		return false;
	}

	savedProfileSnapshots.set(profile.id, JSON.stringify(profile));
	if (saveButton) saveButton.disabled = false;
	updateProfileActionLabels();
	setProfileHistoryStatus(
		savedToServer ? 'Saved to server profile storage.' : 'Saved in this browser only; server save failed.',
		!savedToServer
	);
	return true;
}

function promptUnsavedProfileAction() {
	const dialog = document.getElementById('unsaved-profile-dialog');
	const message = document.getElementById('unsaved-profile-message');
	if (!dialog || !message) {
		setProfileHistoryStatus('Cannot prompt for unsaved profile changes.', true);
		return Promise.resolve('cancel');
	}

	const profile = state.profiles.find(item => item.id === state.activeProfileId);
	message.textContent = `Save changes to "${profile ? profile.name : 'this profile'}" before continuing?`;
	return new Promise(resolve => {
		resolveUnsavedProfilePrompt = resolve;
		dialog.showModal();
	});
}

function finishUnsavedProfilePrompt(action) {
	if (!resolveUnsavedProfilePrompt) return;
	const resolve = resolveUnsavedProfilePrompt;
	resolveUnsavedProfilePrompt = null;
	const dialog = document.getElementById('unsaved-profile-dialog');
	if (dialog && dialog.open) dialog.close();
	resolve(action);
}

async function resolveUnsavedProfileChanges() {
	if (!isActiveProfileDirty()) return true;
	const action = await promptUnsavedProfileAction();
	if (action === 'save') return saveActiveProfile();
	if (action === 'discard') return discardActiveProfileChanges();
	return false;
}

async function handleProfileSelection(profileId) {
	const previousProfileId = state.activeProfileId;
	if (profileId === previousProfileId) return;
	if (!(await resolveUnsavedProfileChanges())) {
		const selectEl = document.getElementById('profile-select');
		if (selectEl) selectEl.value = previousProfileId;
		return;
	}
	applyProfile(profileId);
}

function recordProfileHistory() {
	if (!state.activeProfileId) {
		const snapshot = getProfileSnapshot();
		if (customHistory.entries.length === 0) {
			customHistory.entries.push({
				label: 'Session started',
				detail: '',
				timestamp: new Date().toISOString(),
				snapshot
			});
			customHistory.index = 0;
			renderProfileHistory();
			return;
		}
		const idx = Math.max(0, Math.min(customHistory.index, customHistory.entries.length - 1));
		const previous = customHistory.entries[idx].snapshot;
		if (JSON.stringify(previous) === JSON.stringify(snapshot)) {
			renderProfileHistory();
			return;
		}
		const wasAtEnd = idx === customHistory.entries.length - 1;
		customHistory.entries.splice(idx + 1);
		const description = getHistoryDescription(previous, snapshot, true);
		const now = new Date();
		const lastEntry = customHistory.entries[customHistory.entries.length - 1];
		const baseSnapshot = customHistory.entries.length >= 2 ? customHistory.entries[customHistory.entries.length - 2].snapshot : null;
		if (wasAtEnd && lastEntry && lastEntry.label === description.label && now.getTime() - new Date(lastEntry.timestamp).getTime() < 750) {
			const coalescedDesc = baseSnapshot ? getHistoryDescription(baseSnapshot, snapshot, true) : description;
			lastEntry.label = coalescedDesc.label;
			lastEntry.detail = coalescedDesc.detail;
			lastEntry.timestamp = now.toISOString();
			lastEntry.snapshot = snapshot;
		} else {
			customHistory.entries.push({
				label: description.label,
				detail: description.detail,
				timestamp: now.toISOString(),
				snapshot
			});
		}
		if (customHistory.entries.length > PROFILE_HISTORY_LIMIT) {
			customHistory.entries.splice(0, customHistory.entries.length - PROFILE_HISTORY_LIMIT);
		}
		customHistory.index = customHistory.entries.length - 1;
		renderProfileHistory();
		setProfileHistoryStatus('Session history (unsaved custom filter).');
		return;
	}
	const profile = state.profiles.find(p => p.id === state.activeProfileId);
	if (!profile) return;

	if (!Array.isArray(profile.history) || profile.history.length === 0) {
		profile.history = [{
			label: 'Profile saved',
			detail: '',
			timestamp: new Date().toISOString(),
			snapshot: getProfileSnapshot()
		}];
		profile.historyIndex = 0;
	}

	const historyIndex = Math.max(0, Math.min(profile.historyIndex || 0, profile.history.length - 1));
	const snapshot = getProfileSnapshot();
	const previous = profile.history[historyIndex].snapshot;
	if (JSON.stringify(previous) === JSON.stringify(snapshot)) return;

	const wasAtHistoryEnd = historyIndex === profile.history.length - 1;
	profile.history.splice(historyIndex + 1);
	const description = getHistoryDescription(previous, snapshot, true);
	const now = new Date();
	const lastEntry = profile.history[profile.history.length - 1];
	const baseSnapshot = profile.history.length >= 2 ? profile.history[profile.history.length - 2].snapshot : null;
	if (wasAtHistoryEnd && lastEntry && lastEntry.label === description.label && now.getTime() - new Date(lastEntry.timestamp).getTime() < 750) {
		const coalescedDesc = baseSnapshot ? getHistoryDescription(baseSnapshot, snapshot, true) : description;
		lastEntry.label = coalescedDesc.label;
		lastEntry.detail = coalescedDesc.detail;
		lastEntry.timestamp = now.toISOString();
		lastEntry.snapshot = snapshot;
	} else {
		profile.history.push({
			label: description.label,
			detail: description.detail,
			timestamp: now.toISOString(),
			snapshot
		});
	}
	if (profile.history.length > PROFILE_HISTORY_LIMIT) {
		profile.history.splice(0, profile.history.length - PROFILE_HISTORY_LIMIT);
	}
	profile.historyIndex = profile.history.length - 1;
	Object.assign(profile, snapshot);

	renderProfileHistory();
	updateProfileActionLabels();
	setProfileHistoryStatus('Unsaved changes. Save Changes to keep them.');
}

function applyProfileSnapshot(snapshot) {
	if (!snapshot || !snapshot.ruleTree || snapshot.ruleTree.type !== 'group') {
		setProfileHistoryStatus('Cannot restore an invalid history entry.', true);
		return false;
	}
	const previousUser = state.selectedUser;
	state.ruleTree = JSON.parse(JSON.stringify(snapshot.ruleTree));
	state.searchMode = snapshot.searchMode || 'random';
	state.smartQuery = snapshot.smartQuery || '';
	state.selectedUser = snapshot.user || '';
	state.sampleSize = snapshot.limit || 24;
	state.orderByField = snapshot.orderByField || 'localDateTime';
	state.orderByDirection = snapshot.orderByDirection || 'desc';
	state.includeVideos = snapshot.includeVideos !== false;
	state.includeArchived = !!snapshot.includeArchived;
	state.invertQuery = !!snapshot.invertQuery;

	const accountSelect = document.getElementById('account-select');
	if (accountSelect) accountSelect.value = state.selectedUser;
	updateAccountSwitcherLabel();
	renderAccountMenu();
	syncToolbarControls();
	renderRuleTree();
	syncFromRuleTree();
	if (previousUser !== state.selectedUser) {
		fetchMetadataForUser(state.selectedUser, false);
	}
	return true;
}

function restoreProfileHistory(index) {
	const ctx = getActiveHistoryContext();
	const history = ctx.isProfile ? ctx.target.history : ctx.target.entries;
	if (!Array.isArray(history) || !history[index]) return;

	profileHistoryApplying = true;
	let restored = false;
	try {
		restored = applyProfileSnapshot(history[index].snapshot);
	} finally {
		profileHistoryApplying = false;
	}
	if (!restored) return;
	if (ctx.isProfile) {
		ctx.target.historyIndex = index;
		Object.assign(ctx.target, getProfileSnapshot());
		renderProfileHistory();
		updateProfileActionLabels();
		setProfileHistoryStatus(isActiveProfileDirty() ? 'Unsaved changes. Save Changes to keep them.' : 'No unsaved changes.');
	} else {
		ctx.target.index = index;
		renderProfileHistory();
		setProfileHistoryStatus('Restored session step (custom filter).');
	}
}

function undoProfileHistory() {
	const ctx = getActiveHistoryContext();
	const history = ctx.isProfile ? ctx.target.history : ctx.target.entries;
	const idx = ctx.isProfile ? (ctx.target.historyIndex || 0) : (ctx.target.index || 0);
	if (Array.isArray(history) && idx > 0) {
		restoreProfileHistory(idx - 1);
	}
}

function redoProfileHistory() {
	const ctx = getActiveHistoryContext();
	const history = ctx.isProfile ? ctx.target.history : ctx.target.entries;
	const idx = ctx.isProfile ? (ctx.target.historyIndex || 0) : (ctx.target.index || 0);
	if (Array.isArray(history) && idx < history.length - 1) {
		restoreProfileHistory(idx + 1);
	}
}

function applyProfile(profileId) {
	state.activeProfileId = profileId;
	updateProfileActionLabels();
	const selectEl = document.getElementById('profile-select');
	if (selectEl) selectEl.value = profileId;

	if (!profileId) {
		const compiled = compileRuleTree(state.ruleTree, { invert: state.invertQuery });
		updateInvertBanner(compiled);
		updateCodeViewers(compiled, true);
		renderProfileHistory();
		updateProfileActionLabels();
		return;
	}

	// Load custom saved profile
	const prof = state.profiles.find(p => p.id === profileId);
	if (prof) {
		const previousUser = state.selectedUser;
		profileHistoryApplying = true;
		try {
			if (prof.ruleTree && typeof prof.ruleTree === 'object') {
				state.ruleTree = JSON.parse(JSON.stringify(prof.ruleTree));
				state.invertQuery = !!prof.invertQuery;
			} else if (prof.filterJson) {
				state.invertQuery = false;
				try {
					const ast = JSON.parse(prof.filterJson);
					const group = astToRuleGroup(ast);
					if (group) state.ruleTree = group;
				} catch (e) {
					console.warn('Error parsing profile filterJson:', e);
				}
			} else {
				state.invertQuery = !!prof.invertQuery;
			}

			if (prof.searchMode) state.searchMode = prof.searchMode;
			state.smartQuery = prof.smartQuery || '';
			if (prof.orderByField) state.orderByField = prof.orderByField;
			if (prof.orderByDirection) state.orderByDirection = prof.orderByDirection;
			if (prof.limit && prof.limit > 0) state.sampleSize = prof.limit;
			if (prof.includeVideos !== undefined) state.includeVideos = !!prof.includeVideos;
			if (prof.includeArchived !== undefined) state.includeArchived = !!prof.includeArchived;
			if (prof.user !== undefined) {
				state.selectedUser = prof.user;
				const accSelect = document.getElementById('account-select');
				if (accSelect) accSelect.value = prof.user;
				updateAccountSwitcherLabel();
				renderAccountMenu();
			}

			syncToolbarControls();
			renderRuleTree();
			syncFromRuleTree();
			if (previousUser !== state.selectedUser) {
				fetchMetadataForUser(state.selectedUser, false);
			}
		} finally {
			profileHistoryApplying = false;
		}

		const initializedHistory = !Array.isArray(prof.history) || prof.history.length === 0;
		if (initializedHistory) {
			prof.history = [{
				label: 'Profile saved',
				detail: '',
				timestamp: prof.updatedAt || new Date().toISOString(),
				snapshot: getProfileSnapshot()
			}];
			prof.historyIndex = 0;
		} else {
			prof.historyIndex = Math.max(0, Math.min(prof.historyIndex || 0, prof.history.length - 1));
		}
		savedProfileSnapshots.set(prof.id, JSON.stringify(prof));
		renderProfileHistory();
		updateProfileActionLabels();
		setProfileHistoryStatus(prof.pendingSync
			? 'This profile is saved in this browser only. Use Sync to Server when available.'
			: 'Changes are drafts until you save this profile.');
	}
}

function openSaveProfileModal(asCopy = false) {
	const dialog = document.getElementById('save-profile-dialog');
	const nameInput = document.getElementById('save-profile-name');
	if (!dialog || !nameInput) return;
	saveProfileAsCopy = asCopy;

	const activeProfile = getActiveProfile();
	const currentName = activeProfile ? (activeProfile.name || '') : '';
	nameInput.value = asCopy && currentName ? `${currentName} copy` : '';
	nameInput.setCustomValidity('');

	const dialogTitle = document.getElementById('save-profile-dialog-title');
	const confirmButton = document.getElementById('btn-confirm-save-profile');
	if (dialogTitle) {
		dialogTitle.textContent = asCopy ? '⧉ Save Profile as Copy' : '💾 Save Search Profile';
	}
	if (confirmButton) {
		confirmButton.disabled = false;
		confirmButton.textContent = asCopy ? 'Save Copy' : 'Save Profile';
	}

	const filterEl = document.getElementById('profile-summary-filter');
	const modeEl = document.getElementById('profile-summary-mode');
	const userEl = document.getElementById('profile-summary-user');
	const togglesEl = document.getElementById('profile-summary-toggles');

	if (filterEl) {
		filterEl.textContent = state.invertQuery
			? '🌲 Current Rule Tree & Filter JSON criteria (Inverted)'
			: '🌲 Current Rule Tree & Filter JSON criteria';
	}

	if (modeEl) modeEl.textContent = `⚡ Mode: ${{ metadata: 'Sorted Timeline', smart: `Smart Search "${state.smartQuery}"` }[state.searchMode] || 'Random Sample'}` + (state.searchMode === 'metadata' ? ` (${state.orderByField} ${state.orderByDirection.toUpperCase()})` : '');
	if (userEl) userEl.textContent = `👤 Account: ${state.selectedUser ? `@${state.selectedUser}` : 'All Accounts'}`;
	if (togglesEl) togglesEl.textContent = `🎬 Videos: ${state.includeVideos ? 'Included' : 'Excluded'}, Archived: ${state.includeArchived ? 'Included' : 'Excluded'}, Sample: ${state.sampleSize}`;

	dialog.showModal();
	nameInput.focus();
	nameInput.select();
}

async function handleSaveProfileSubmit(e) {
	e.preventDefault();
	const nameInput = document.getElementById('save-profile-name');
	const dialog = document.getElementById('save-profile-dialog');
	const confirmButton = document.getElementById('btn-confirm-save-profile');
	const name = nameInput ? nameInput.value.trim() : '';
	if (!name) {
		if (nameInput) {
			nameInput.setCustomValidity('Please enter a profile name.');
			nameInput.reportValidity();
			nameInput.focus();
		}
		return;
	}

	const snapshot = getProfileSnapshot();
	const activeProfile = getActiveProfile();
	const sourceProfileId = saveProfileAsCopy && activeProfile ? activeProfile.id : '';
	const copiedFrom = saveProfileAsCopy && activeProfile ? (activeProfile.name || '') : '';
	const profileData = {
		id: '',
		name: name,
		filterJson: snapshot.filterJson,
		ruleTree: snapshot.ruleTree,
		searchMode: state.searchMode,
		smartQuery: state.smartQuery,
		user: state.selectedUser,
		limit: state.sampleSize,
		orderByField: state.orderByField,
		orderByDirection: state.orderByDirection,
		includeVideos: state.includeVideos,
		includeArchived: state.includeArchived,
		invertQuery: state.invertQuery,
		updatedAt: new Date().toISOString(),
		history: [{
			label: copiedFrom ? `Copied from ${copiedFrom}` : 'Profile saved',
			detail: '',
			timestamp: new Date().toISOString(),
			snapshot
		}],
		historyIndex: 0
	};

	if (confirmButton) confirmButton.disabled = true;
	let savedToServer = false;
	try {
		try {
			const resp = await fetch('/api/profiles', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(profileData)
			});
			if (!resp.ok) throw new Error(`Profile save failed (${resp.status})`);
			const data = await resp.json();
			if (!data.profile || !data.profile.id) throw new Error('Profile save response did not include an ID');
			profileData.id = data.profile.id;
			profileData.createdAt = data.profile.createdAt || profileData.createdAt;
			profileData.updatedAt = data.profile.updatedAt || profileData.updatedAt;
			savedToServer = true;
		} catch (err) {
			console.warn('Saving profile to server failed:', err);
			if (!profileData.id) {
				profileData.id = 'prof_' + Date.now();
			}
		}
		if (savedToServer) {
			delete profileData.pendingSync;
			profileData.serverBacked = true;
		} else {
			profileData.pendingSync = true;
		}

		const nextProfiles = [...state.profiles];
		if (sourceProfileId && isProfileDirty(sourceProfileId)) {
			const sourceSnapshot = savedProfileSnapshots.get(sourceProfileId);
			const sourceIndex = nextProfiles.findIndex(p => p.id === sourceProfileId);
			if (sourceIndex >= 0) {
				if (sourceSnapshot === undefined) nextProfiles.splice(sourceIndex, 1);
				else nextProfiles[sourceIndex] = JSON.parse(sourceSnapshot);
			}
		}

		const idx = nextProfiles.findIndex(p => p.id === profileData.id);
		if (idx >= 0) {
			nextProfiles[idx] = profileData;
		} else {
			nextProfiles.push(profileData);
		}

		const savedLocally = saveProfilesToLocalStorage(nextProfiles);
		if (!savedToServer && !savedLocally) {
			if (dialog) dialog.close();
			setProfileHistoryStatus('Could not save the profile. Check the server or browser storage and try again.', true);
			return;
		}

		state.profiles = nextProfiles;
		savedProfileSnapshots.set(profileData.id, JSON.stringify(profileData));
		state.activeProfileId = profileData.id;
		saveProfileAsCopy = false;
		if (dialog) dialog.close();
		renderProfilesDropdown();
		renderProfileHistory();
		setProfileHistoryStatus(
			savedToServer ? 'Saved to server profile storage.' : 'Saved in this browser only; server save failed.',
			!savedToServer
		);
	} finally {
		if (confirmButton) confirmButton.disabled = false;
	}
}

function openRenameProfileModal() {
	const profile = getActiveProfile();
	const dialog = document.getElementById('rename-profile-dialog');
	const nameInput = document.getElementById('rename-profile-name');
	const confirmButton = document.getElementById('btn-confirm-rename-profile');
	if (!profile || !dialog || !nameInput) return;

	nameInput.value = profile.name || '';
	nameInput.setCustomValidity('');
	if (confirmButton) confirmButton.disabled = false;

	dialog.showModal();
	nameInput.focus();
	nameInput.select();
}

async function handleRenameProfileSubmit(e) {
	e.preventDefault();
	const dialog = document.getElementById('rename-profile-dialog');
	const nameInput = document.getElementById('rename-profile-name');
	const confirmButton = document.getElementById('btn-confirm-rename-profile');
	const newName = nameInput ? nameInput.value.trim() : '';
	if (!newName) {
		if (nameInput) {
			nameInput.setCustomValidity('Please enter a profile name.');
			nameInput.reportValidity();
			nameInput.focus();
		}
		return;
	}

	const profile = getActiveProfile();
	if (!profile) {
		if (dialog && dialog.open) dialog.close();
		return;
	}
	if (newName === profile.name) {
		if (dialog && dialog.open) dialog.close();
		return;
	}

	if (confirmButton) confirmButton.disabled = true;
	try {
		const savedSnapshot = savedProfileSnapshots.get(profile.id);
		const savedCopy = savedSnapshot !== undefined ? JSON.parse(savedSnapshot) : JSON.parse(JSON.stringify(profile));
		const nowIso = new Date().toISOString();
		const isServerBacked = !!savedCopy.serverBacked || !savedCopy.pendingSync;

		let renamedOnServer = false;
		if (isServerBacked) {
			try {
				const resp = await fetch(`/api/profiles/${encodeURIComponent(profile.id)}`, {
					method: 'PATCH',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ name: newName })
				});
				if (resp.status === 400) {
					const errData = await resp.json().catch(() => ({}));
					if (nameInput) {
						nameInput.setCustomValidity(errData.error || 'Please enter a valid profile name.');
						nameInput.reportValidity();
						nameInput.focus();
					}
					return;
				}
				if (!resp.ok) throw new Error(`Profile rename failed (${resp.status})`);
				const data = await resp.json();
				savedCopy.name = (data.profile && data.profile.name) || newName;
				savedCopy.updatedAt = (data.profile && data.profile.updatedAt) || nowIso;
				savedCopy.serverBacked = true;
				renamedOnServer = true;
			} catch (err) {
				console.warn('Renaming profile on server failed:', err);
				savedCopy.name = newName;
				savedCopy.updatedAt = nowIso;
				savedCopy.pendingSync = true;
			}
		} else {
			savedCopy.name = newName;
			savedCopy.updatedAt = nowIso;
			savedCopy.pendingSync = true;
		}

		const profilesToStore = getSavedProfilesForStorage(savedCopy);
		const savedLocally = saveProfilesToLocalStorage(profilesToStore);
		if (!renamedOnServer && !savedLocally) {
			if (dialog && dialog.open) dialog.close();
			setProfileHistoryStatus('Could not rename the profile. Check the server or browser storage and try again.', true);
			return;
		}

		applyRenamedProfileState(profile.id, savedCopy);
		if (dialog && dialog.open) dialog.close();
		renderProfilesDropdown();
		if (isServerBacked && !renamedOnServer) {
			setProfileHistoryStatus(`Renamed to "${savedCopy.name}" in this browser only; server rename failed.`, true);
		} else if (!isServerBacked) {
			setProfileHistoryStatus(`Renamed profile to "${savedCopy.name}" (saved in this browser; Sync to Server when available).`);
		} else if (savedCopy.pendingSync) {
			setProfileHistoryStatus(`Renamed profile to "${savedCopy.name}". Filter changes are still pending server sync.`);
		} else {
			setProfileHistoryStatus(`Renamed profile to "${savedCopy.name}".`);
		}
	} finally {
		if (confirmButton) confirmButton.disabled = false;
	}
}

async function handleDeleteProfile() {
	const profile = getActiveProfile();
	if (!profile) return;
	const idToDelete = profile.id;
	const name = profile.name || 'this profile';
	const dirtyNotice = isProfileDirty(idToDelete) ? ' Any unsaved changes will also be lost.' : '';
	if (!confirm(`Are you sure you want to delete profile "${name}"?${dirtyNotice}`)) {
		return;
	}

	const remainingProfiles = state.profiles.filter(p => p.id !== idToDelete);
	const serverBacked = !!profile.serverBacked || !profile.pendingSync;
	if (!serverBacked) {
		if (!saveProfilesToLocalStorage(remainingProfiles)) {
			setProfileHistoryStatus('Could not delete the browser-only profile from local storage.', true);
			return;
		}
		state.profiles = remainingProfiles;
		savedProfileSnapshots.delete(idToDelete);
		state.activeProfileId = '';
		renderProfilesDropdown();
		renderProfileHistory();
		setProfileHistoryStatus('Profile deleted from this browser.');
		return;
	}

	const profilesWithDeletionMarker = state.profiles.map(item =>
		item.id === idToDelete ? { ...item, deletePending: true } : item
	);
	saveProfilesToLocalStorage(profilesWithDeletionMarker);

	try {
		const response = await fetch(`/api/profiles/${encodeURIComponent(idToDelete)}`, {
			method: 'DELETE'
		});
		if (!response.ok) throw new Error(`Profile deletion failed (${response.status})`);
	} catch (err) {
		console.warn('Could not delete profile from server:', err);
		const restoredLocally = saveProfilesToLocalStorage();
		setProfileHistoryStatus(
			restoredLocally
				? 'Could not delete the profile from server storage.'
				: 'Could not delete the profile, and its browser storage state could not be restored.',
			true
		);
		return;
	}

	state.profiles = remainingProfiles;
	savedProfileSnapshots.delete(idToDelete);
	const savedLocally = saveProfilesToLocalStorage();
	state.activeProfileId = '';
	renderProfilesDropdown();
	renderProfileHistory();
	setProfileHistoryStatus(savedLocally ? 'Profile deleted.' : 'Profile deleted from server.', !savedLocally);
}

function hasPendingProfileSave() {
	const saveDialog = document.getElementById('save-profile-dialog');
	if (saveDialog && saveDialog.open) {
		if (saveProfileAsCopy) return true;
		const nameInput = document.getElementById('save-profile-name');
		if (nameInput && nameInput.value.trim()) return true;
	}

	const renameDialog = document.getElementById('rename-profile-dialog');
	if (renameDialog && renameDialog.open) {
		const renameInput = document.getElementById('rename-profile-name');
		const name = renameInput ? renameInput.value.trim() : '';
		const profile = getActiveProfile();
		if (name && profile && profile.name !== name) return true;
	}

	return false;
}

function applyTheme(theme, persist = true) {
	const normalized = (theme === 'light' || theme === 'dark') ? theme : 'auto';
	const meta = document.querySelector('meta[name="color-scheme"]');
	document.querySelectorAll('.theme-btn').forEach(b => b.classList.toggle('active', b.dataset.theme === normalized));
	if (normalized === 'auto') {
		document.documentElement.removeAttribute('data-theme');
		if (meta) meta.content = 'light dark';
		if (persist) {
			try { localStorage.removeItem('color-scheme'); } catch (_) {}
		}
	} else {
		document.documentElement.setAttribute('data-theme', normalized);
		if (meta) meta.content = normalized;
		if (persist) {
			try { localStorage.setItem('color-scheme', normalized); } catch (_) {}
		}
	}
}

document.addEventListener('DOMContentLoaded', () => {
	setupDialogLightDismissFallback();
	let initialTheme = 'auto';
	try {
		const savedTheme = localStorage.getItem('color-scheme');
		if (savedTheme === 'light' || savedTheme === 'dark') initialTheme = savedTheme;
	} catch (_) {}
	applyTheme(initialTheme, false);
	window.addEventListener('storage', (event) => {
		if (event.key === 'color-scheme') {
			applyTheme(event.newValue || 'auto', false);
		}
	});
	bootstrapApp();
	window.addEventListener('beforeunload', event => {
		if (!isActiveProfileDirty() && !hasPendingProfileSave()) return;
		event.preventDefault();
		event.returnValue = '';
	});

	const unsavedProfileDialog = document.getElementById('unsaved-profile-dialog');
	if (unsavedProfileDialog) {
		unsavedProfileDialog.querySelectorAll('[data-unsaved-action]').forEach(button => {
			button.addEventListener('click', () => finishUnsavedProfilePrompt(button.dataset.unsavedAction));
		});
		unsavedProfileDialog.addEventListener('close', () => finishUnsavedProfilePrompt('cancel'));
	}

	document.addEventListener('keydown', (event) => {
		const assetDialog = document.getElementById('asset-dialog');
		if (assetDialog && assetDialog.open && !event.ctrlKey && !event.metaKey && !event.altKey) {
			if (event.key === 'ArrowLeft' && state.lightboxIndex > 0) {
				event.preventDefault();
				openAssetModal(state.lightboxIndex - 1);
				return;
			}
			if (event.key === 'ArrowRight' && state.lightboxIndex >= 0 && state.lightboxIndex < state.lastAssets.length - 1) {
				event.preventDefault();
				openAssetModal(state.lightboxIndex + 1);
				return;
			}
		}

		if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
		if (event.key.toLowerCase() === 's') {
			event.preventDefault();
			const activeProf = getActiveProfile();
			if (activeProf) {
				if (isActiveProfileDirty() || activeProf.pendingSync) {
					saveActiveProfile();
				} else {
					setProfileHistoryStatus('No unsaved changes.');
				}
			} else {
				openSaveProfileModal(false);
			}
			return;
		}
		const target = event.target;
		if (target instanceof Element && target.matches('input, textarea, select, [contenteditable="true"]')) return;
		const ctx = getActiveHistoryContext();
		const history = ctx.isProfile ? ctx.target.history : ctx.target.entries;
		if (!Array.isArray(history) || history.length < 2) return;
		if (event.key.toLowerCase() === 'z') {
			event.preventDefault();
			if (event.shiftKey) redoProfileHistory();
			else undoProfileHistory();
		} else if (event.key.toLowerCase() === 'y') {
			event.preventDefault();
			redoProfileHistory();
		}
	});

	// Close dropdowns when clicking outside value box
	document.addEventListener('click', (e) => {
		if (e.target && (e.target.closest('.rt-value-box') || e.target.closest('.rt-dropdown-item'))) {
			return;
		}
		document.querySelectorAll('.rt-dropdown-menu.open').forEach(el => el.classList.remove('open'));
	});

	// Delegated events for rule tree chips & dropdown options
	const ruleTreeMount = document.getElementById('rule-tree-mount');
	if (ruleTreeMount) {
		ruleTreeMount.addEventListener('click', (e) => {
			const chipX = e.target.closest('[data-action="remove-chip"]');
			if (chipX) {
				rtRemoveMultiValue(chipX.dataset.ruleId, chipX.dataset.value, e);
				return;
			}
			const ddItem = e.target.closest('[data-action="toggle-opt"]');
			if (ddItem) {
				rtToggleMultiValue(ddItem.dataset.ruleId, ddItem.dataset.value, e);
				return;
			}
			const ddWrap = e.target.closest('[data-action="open-dd"]');
			if (ddWrap) {
				rtOpenDropdown(ddWrap.dataset.ruleId, e);
			}
		});
	}

	// Delegated account filtering on asset grid & asset dialog
	const assetsGrid = document.getElementById('assets-grid');
	if (assetsGrid) {
		assetsGrid.addEventListener('click', (e) => {
			const accountBtn = e.target.closest('[data-filter-account]');
			if (accountBtn) {
				e.stopPropagation();
				filterByAccount(accountBtn.dataset.filterAccount);
			}
		});
	}

	const assetDialogBody = document.getElementById('asset-dialog-body');
	if (assetDialogBody) {
		assetDialogBody.addEventListener('click', (e) => {
			const accountBtn = e.target.closest('[data-filter-account]');
			if (accountBtn) {
				const d = document.getElementById('asset-dialog');
				if (d) d.close();
				filterByAccount(accountBtn.dataset.filterAccount);
				return;
			}
			const quickBtn = e.target.closest('[data-quick-field]');
			if (quickBtn) {
				addQuickFilterFromAsset(quickBtn.dataset.quickField, quickBtn.dataset.quickValue);
			}
		});
	}

	const lightboxPrevBtn = document.getElementById('btn-lightbox-prev');
	if (lightboxPrevBtn) {
		lightboxPrevBtn.addEventListener('click', () => {
			if (state.lightboxIndex > 0) openAssetModal(state.lightboxIndex - 1);
		});
	}

	const lightboxNextBtn = document.getElementById('btn-lightbox-next');
	if (lightboxNextBtn) {
		lightboxNextBtn.addEventListener('click', () => {
			if (state.lightboxIndex >= 0 && state.lightboxIndex < state.lastAssets.length - 1) {
				openAssetModal(state.lightboxIndex + 1);
			}
		});
	}

	// Delegated account selection in topbar account menu
	const accountMenuPopover = document.getElementById('account-menu-popover');
	if (accountMenuPopover) {
		accountMenuPopover.addEventListener('click', (e) => {
			const itemBtn = e.target.closest('[data-select-account]');
			if (itemBtn) {
				selectAccount(itemBtn.dataset.selectAccount || '');
			}
		});
	}

	// Theme switcher
	document.querySelectorAll('.theme-btn').forEach(btn => {
		btn.addEventListener('click', () => {
			applyTheme(btn.dataset.theme, true);
		});
	});

	// Connection status dialog trigger
	const connStatusBtn = document.getElementById('connection-status');
	if (connStatusBtn) {
		connStatusBtn.addEventListener('click', () => openConnectionDialog());
	}

	// Account dropdown switcher button trigger
	const accountSwitcherBtn = document.getElementById('account-switcher-btn');
	if (accountSwitcherBtn) {
		accountSwitcherBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			toggleAccountMenu();
		});
	}

	// Close account menu popover when clicking outside
	document.addEventListener('click', (e) => {
		const wrap = document.getElementById('account-dropdown-wrap');
		if (wrap && !wrap.contains(e.target)) {
			closeAccountMenu();
		}
	});

	// Account change (from hidden native select or sync)
	const accountSelect = document.getElementById('account-select');
	if (accountSelect) {
		accountSelect.addEventListener('change', () => {
			selectAccount(accountSelect.value);
		});
	}

	// Refresh metadata and live search results button
	const refreshBtn = document.getElementById('btn-refresh-meta');
	if (refreshBtn) {
		refreshBtn.addEventListener('click', () => {
			refreshMetadataAndResults();
		});
	}

	// Search Profiles
	const profileSelect = document.getElementById('profile-select');
	if (profileSelect) {
		profileSelect.addEventListener('change', (e) => handleProfileSelection(e.target.value));
	}

	const saveProfileBtn = document.getElementById('btn-save-profile');
	if (saveProfileBtn) {
		saveProfileBtn.addEventListener('click', () => {
			const profile = getActiveProfile();
			if (profile) {
				if (isActiveProfileDirty() || profile.pendingSync) saveActiveProfile();
			} else {
				openSaveProfileModal(false);
			}
		});
	}

	const renameProfileBtn = document.getElementById('btn-rename-profile');
	if (renameProfileBtn) {
		renameProfileBtn.addEventListener('click', () => openRenameProfileModal());
	}

	const copyProfileBtn = document.getElementById('btn-copy-profile');
	if (copyProfileBtn) {
		copyProfileBtn.addEventListener('click', () => openSaveProfileModal(true));
	}

	const exportProfilesBtn = document.getElementById('btn-export-profiles');
	if (exportProfilesBtn) {
		exportProfilesBtn.addEventListener('click', handleExportProfiles);
	}

	const importProfilesBtn = document.getElementById('btn-import-profiles');
	const importProfilesInput = document.getElementById('import-profiles-input');
	if (importProfilesBtn && importProfilesInput) {
		importProfilesBtn.addEventListener('click', () => importProfilesInput.click());
		importProfilesInput.addEventListener('change', async () => {
			const file = importProfilesInput.files && importProfilesInput.files[0];
			importProfilesInput.value = '';
			if (file) await handleImportProfilesFile(file);
		});
	}

	const deleteProfileBtn = document.getElementById('btn-delete-profile');
	if (deleteProfileBtn) {
		deleteProfileBtn.addEventListener('click', () => handleDeleteProfile());
	}

	const discardProfileBtn = document.getElementById('btn-discard-profile');
	if (discardProfileBtn) {
		discardProfileBtn.addEventListener('click', () => {
			discardActiveProfileChanges();
		});
	}

	const clearFilterBtn = document.getElementById('btn-clear-filter');
	if (clearFilterBtn) {
		clearFilterBtn.addEventListener('click', () => {
			state.invertQuery = false;
			state.ruleTree = { id: 'root', type: 'group', combiner: 'AND', children: [] };
			renderRuleTree();
			syncFromRuleTree();
		});
	}

	const undoProfileBtn = document.getElementById('btn-undo-profile');
	if (undoProfileBtn) {
		undoProfileBtn.addEventListener('click', (e) => {
			e.preventDefault();
			e.stopPropagation();
			undoProfileHistory();
		});
	}

	const redoProfileBtn = document.getElementById('btn-redo-profile');
	if (redoProfileBtn) {
		redoProfileBtn.addEventListener('click', (e) => {
			e.preventDefault();
			e.stopPropagation();
			redoProfileHistory();
		});
	}

	const saveProfileForm = document.getElementById('save-profile-form');
	if (saveProfileForm) {
		saveProfileForm.addEventListener('submit', handleSaveProfileSubmit);
	}
	const saveProfileNameInput = document.getElementById('save-profile-name');
	if (saveProfileNameInput) {
		saveProfileNameInput.addEventListener('input', () => saveProfileNameInput.setCustomValidity(''));
	}

	const cancelSaveProfileBtn = document.getElementById('btn-cancel-save-profile');
	if (cancelSaveProfileBtn) {
		cancelSaveProfileBtn.addEventListener('click', () => {
			saveProfileAsCopy = false;
			const dialog = document.getElementById('save-profile-dialog');
			if (dialog) dialog.close();
		});
	}
	const saveProfileDialog = document.getElementById('save-profile-dialog');
	if (saveProfileDialog) {
		saveProfileDialog.addEventListener('close', () => { saveProfileAsCopy = false; });
	}

	const renameProfileForm = document.getElementById('rename-profile-form');
	if (renameProfileForm) {
		renameProfileForm.addEventListener('submit', handleRenameProfileSubmit);
	}
	const renameProfileNameInput = document.getElementById('rename-profile-name');
	if (renameProfileNameInput) {
		renameProfileNameInput.addEventListener('input', () => renameProfileNameInput.setCustomValidity(''));
	}

	const cancelRenameProfileBtn = document.getElementById('btn-cancel-rename-profile');
	if (cancelRenameProfileBtn) {
		cancelRenameProfileBtn.addEventListener('click', () => {
			const dialog = document.getElementById('rename-profile-dialog');
			if (dialog) dialog.close();
		});
	}

	// Code Tabs (Filter JSON / Request Body / cURL)
	document.querySelectorAll('.json-tab-btn').forEach(btn => {
		btn.addEventListener('click', () => {
			const tab = btn.dataset.codeTab;
			state.activeCodeTab = tab;
			document.querySelectorAll('.json-tab-btn').forEach(b => {
				const isSelected = b.dataset.codeTab === tab;
				b.classList.toggle('active', isSelected);
				b.setAttribute('aria-selected', isSelected ? 'true' : 'false');
			});
			document.getElementById('code-pane-filter').hidden = (tab !== 'filter');
			document.getElementById('code-pane-request').hidden = (tab !== 'request');
			document.getElementById('code-pane-curl').hidden = (tab !== 'curl');
		});
	});

	// Filter JSON Editor events
	const jsonEditor = document.getElementById('filter-json-editor');
	if (jsonEditor) {
		jsonEditor.addEventListener('input', () => {
			const text = jsonEditor.value.trim();
			if (!text || text === '{}') {
				setJsonSyncStatus('dirty', '✏️ Edited — click Apply to Tree');
				return;
			}
			try {
				const parsed = JSON.parse(text);
				if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
					setJsonSyncStatus('error', '⚠️ Must be a JSON object');
				} else {
					setJsonSyncStatus('dirty', '✏️ Valid JSON — click Apply to Tree');
				}
			} catch (err) {
				const msg = (err && err.message ? err.message : 'Syntax Error').split('\n')[0];
				setJsonSyncStatus('error', `⚠️ ${msg}`);
			}
		});

		jsonEditor.addEventListener('keydown', (e) => {
			if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
				e.preventDefault();
				applyJsonEditorToTree();
			}
		});
	}

	const applyBtn = document.getElementById('btn-apply-json');
	if (applyBtn) {
		applyBtn.addEventListener('click', applyJsonEditorToTree);
	}

	const formatBtn = document.getElementById('btn-format-json');
	if (formatBtn && jsonEditor) {
		formatBtn.addEventListener('click', () => {
			try {
				const parsed = JSON.parse(jsonEditor.value || '{}');
				jsonEditor.value = JSON.stringify(parsed, null, 2);
			} catch (err) {
				setJsonSyncStatus('error', '⚠️ Cannot format invalid JSON');
			}
		});
	}

	const copyBtn = document.getElementById('btn-copy-code');
	if (copyBtn) {
		copyBtn.addEventListener('click', () => {
			let targetId = 'filter-json-editor';
			if (state.activeCodeTab === 'request') targetId = 'request-body-viewer';
			if (state.activeCodeTab === 'curl') targetId = 'curl-viewer';
			const el = document.getElementById(targetId);
			if (!el || !navigator.clipboard) return;
			navigator.clipboard.writeText(el.value).then(() => {
				const orig = copyBtn.textContent;
				copyBtn.textContent = '✓ Copied!';
				setTimeout(() => { copyBtn.textContent = orig; }, 1600);
			});
		});
	}

	// Search Mode (Random vs Metadata vs Smart)
	document.querySelectorAll('.seg-btn[data-search-mode], .mode-toggle-btn[data-search-mode]').forEach(btn => {
		btn.addEventListener('click', () => {
			if (btn.dataset.searchMode === state.searchMode) return;
			state.searchMode = btn.dataset.searchMode;
			syncToolbarControls();
			syncFromRuleTree();
			if (state.searchMode === 'smart' && !state.smartQuery.trim()) {
				const smartInput = document.getElementById('smart-query-input');
				if (smartInput) smartInput.focus();
			}
		});
	});

	// Reshuffle button
	const reshuffleBtn = document.getElementById('btn-reshuffle');
	if (reshuffleBtn) {
		reshuffleBtn.addEventListener('click', () => {
			runLiveSearch();
		});
	}

	// Smart Search phrase: runs on Enter or the Search button (semantic search is expensive)
	const smartInputEl = document.getElementById('smart-query-input');
	const runSmartSearch = () => {
		state.smartQuery = smartInputEl ? smartInputEl.value.trim() : '';
		syncFromRuleTree({ skipFilterEditor: true });
	};
	if (smartInputEl) {
		smartInputEl.addEventListener('input', () => { state.smartQuery = smartInputEl.value; });
		smartInputEl.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				runSmartSearch();
			}
		});
	}
	const smartRunBtn = document.getElementById('btn-smart-run');
	if (smartRunBtn) smartRunBtn.addEventListener('click', runSmartSearch);

	// Metadata Sort
	const sortSelect = document.getElementById('metadata-sort-select');
	if (sortSelect) {
		sortSelect.addEventListener('change', () => {
			const [field, dir] = sortSelect.value.split(':');
			state.orderByField = field || 'localDateTime';
			state.orderByDirection = dir || 'desc';
			syncFromRuleTree({ skipFilterEditor: true });
		});
	}

	// Video & Archived toggles
	const vidToggle = document.getElementById('toggle-include-videos');
	if (vidToggle) {
		vidToggle.addEventListener('change', () => {
			state.includeVideos = vidToggle.checked;
			syncFromRuleTree({ skipFilterEditor: true });
		});
	}

	const archToggle = document.getElementById('toggle-include-archived');
	if (archToggle) {
		archToggle.addEventListener('change', () => {
			state.includeArchived = archToggle.checked;
			syncFromRuleTree({ skipFilterEditor: true });
		});
	}

	// Sample size pills
	document.querySelectorAll('.limit-pill').forEach(btn => {
		btn.addEventListener('click', () => {
			state.sampleSize = parseInt(btn.dataset.limit, 10) || 24;
			syncToolbarControls();
			syncFromRuleTree({ skipFilterEditor: true });
		});
	});

	// Load More button
	const loadMoreBtn = document.getElementById('btn-load-more');
	if (loadMoreBtn) {
		loadMoreBtn.addEventListener('click', () => {
			if (state.sampleSize < 48) state.sampleSize = 48;
			else if (state.sampleSize < 96) state.sampleSize = 96;
			else if (state.sampleSize < 144) state.sampleSize = 144;
			else state.sampleSize = 200;
			syncToolbarControls();
			syncFromRuleTree({ skipFilterEditor: true });
		});
	}
});

