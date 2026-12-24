// Bookmark tree serialization, merge and apply helpers.
// Local Chromium bookmark IDs are not stable across devices, so the synced
// representation is a portable tree: { v:1, roots:[{slot,title,children:[...]}] }.
import { LError } from './i18n.js';

let suppressUntil = 0;

export function suppressBookmarkEvents(ms = 1800) {
  suppressUntil = Math.max(suppressUntil, Date.now() + ms);
}

export function isBookmarkEventSuppressed() {
  return Date.now() < suppressUntil;
}

function serializeNode(node) {
  if (!node) return null;
  if (typeof node.url === 'string') {
    return { title: node.title || '', url: node.url };
  }
  const children = [];
  for (const c of node.children || []) {
    const s = serializeNode(c);
    if (s) children.push(s);
  }
  return { title: node.title || '', children };
}

export async function buildBookmarkTree() {
  const tree = await chrome.bookmarks.getTree();
  const rootNode = tree && tree[0];
  const roots = [];
  const rootsChildren = (rootNode && rootNode.children) || [];
  rootsChildren.forEach((root, slot) => {
    const children = [];
    for (const c of root.children || []) {
      const s = serializeNode(c);
      if (s) children.push(s);
    }
    roots.push({ slot, title: root.title || '', children });
  });
  return { v: 1, roots };
}

async function createChildren(parentId, nodes) {
  let index = 0;
  for (const node of nodes) {
    try {
      if (typeof node.url === 'string') {
        await chrome.bookmarks.create({ parentId, index, title: node.title || '', url: node.url });
      } else {
        const folder = await chrome.bookmarks.create({ parentId, index, title: node.title || '' });
        await createChildren(folder.id, node.children || []);
      }
    } catch (e) {
      // Skip nodes the browser refuses (e.g. managed bookmarks); keep going.
    }
    index++;
  }
}

export async function applyBookmarkTree(payload) {
  if (!payload || !Array.isArray(payload.roots)) throw LError('err.invalidBookmarks');
  suppressBookmarkEvents(2500);
  const tree = await chrome.bookmarks.getTree();
  const rootNode = tree && tree[0];
  if (!rootNode) throw LError('err.bookmarkRootNotFound');
  const localRoots = rootNode.children || [];
  for (const r of payload.roots) {
    const localRoot = localRoots[r.slot] || localRoots.find((x) => x.title === r.title);
    if (!localRoot) continue;
    const existing = localRoot.children || [];
    for (const child of existing) {
      try { await chrome.bookmarks.removeTree(child.id); } catch { /* managed node */ }
    }
    await createChildren(localRoot.id, r.children || []);
  }
  const after = await buildBookmarkTree();
  return after;
}

function sameNodeKey(node, isFolder) {
  if (isFolder) return 'F:' + (node.title || '');
  return 'B:' + (node.url || '') + '|' + (node.title || '');
}

function mergeNodeLists(aList, bList) {
  const result = [];
  const indexByKey = new Map();
  const add = (node, isFolder) => {
    const key = sameNodeKey(node, isFolder);
    if (indexByKey.has(key)) {
      const idx = indexByKey.get(key);
      if (isFolder) {
        result[idx] = { ...result[idx], children: mergeNodeLists(result[idx].children || [], node.children || []) };
      }
      return;
    }
    indexByKey.set(key, result.length);
    result.push(isFolder ? { title: node.title || '', children: (node.children || []).map((c) => ({ ...c })) } : { title: node.title || '', url: node.url });
  };
  for (const n of aList || []) add(n, typeof n.url !== 'string');
  for (const n of bList || []) add(n, typeof n.url !== 'string');
  return result;
}

// Union merge: nothing from either side is lost; duplicate folders with the
// same title are merged recursively, duplicate URLs in the same folder collapse.
export function mergeBookmarkTrees(a, b) {
  const rootsA = (a && Array.isArray(a.roots)) ? a.roots : [];
  const rootsB = (b && Array.isArray(b.roots)) ? b.roots : [];
  const maxSlots = Math.max(rootsA.length, rootsB.length);
  const roots = [];
  for (let slot = 0; slot < maxSlots; slot++) {
    const ra = rootsA.find((r) => r.slot === slot) || { slot, title: '', children: [] };
    const rb = rootsB.find((r) => r.slot === slot) || { slot, title: '', children: [] };
    roots.push({ slot, title: ra.title || rb.title || '', children: mergeNodeLists(ra.children, rb.children) });
  }
  return { v: 1, roots };
}

export function bookmarkTreeEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function countBookmarkNodes(payload) {
  let urls = 0, folders = 0;
  const walk = (n) => {
    if (!n) return;
    if (typeof n.url === 'string') { urls++; return; }
    folders++;
    for (const c of n.children || []) walk(c);
  };
  for (const r of (payload && payload.roots) || []) {
    for (const c of r.children || []) walk(c);
  }
  return { urls, folders };
}
