import assert from 'node:assert/strict';
import { mergeBookmarkTrees, bookmarkTreeEqual, countBookmarkNodes } from '../lib/bookmarks.js';

const A = {
  v: 1,
  roots: [
    { slot: 0, title: 'bar', children: [
      { title: 'Work', children: [{ title: 'Docs', url: 'https://docs.example/' }] },
      { title: 'Example', url: 'https://example.com/' },
    ] },
    { slot: 1, title: 'other', children: [] },
  ],
};
const B = {
  v: 1,
  roots: [
    { slot: 0, title: 'bar', children: [
      { title: 'Work', children: [
        { title: 'Docs', url: 'https://docs.example/' },
        { title: 'Wiki', url: 'https://wiki.example/' },
      ] },
      { title: 'News', url: 'https://news.example/' },
    ] },
    { slot: 1, title: 'other', children: [{ title: 'Other', url: 'https://other.example/' }] },
    { slot: 2, title: 'mobile', children: [{ title: 'M', url: 'https://m.example/' }] },
  ],
};

const merged = mergeBookmarkTrees(A, B);
const counts = countBookmarkNodes(merged);
assert.equal(counts.urls, 6, 'all unique URLs must survive merge');
// Duplicate folder title merged recursively; duplicate URL collapsed.
assert.equal(merged.roots[0].children.filter((n) => !n.url).length, 1);
assert.equal(merged.roots[0].children[0].children.length, 2);
assert.equal(merged.roots[0].children.filter((n) => n.url === 'https://example.com/').length, 1);
assert.equal(merged.roots[1].children.length, 1);
assert.equal(merged.roots[2].children.length, 1);
const mergedReverse = mergeBookmarkTrees(B, A);
assert.deepEqual(countBookmarkNodes(mergedReverse), counts, 'merge must preserve the same union in either order');
assert.equal(countBookmarkNodes(A).urls, 2);
assert.equal(bookmarkTreeEqual(merged, merged), true);
assert.equal(bookmarkTreeEqual(A, B), false);
console.log('ok  bookmark merge/count tests passed');
