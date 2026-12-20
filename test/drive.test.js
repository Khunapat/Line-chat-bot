import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DriveArchive } from '../src/drive.js';

// The app's Drive access covers every archive of the same Google account (a
// personal one, each group, a group's private health folder). File search and
// "recent files" must only ever return this archive's own files.
function archiveWithFakeDrive() {
  const d = new DriveArchive({ clientId: 'id', clientSecret: 's', refreshToken: 'r', subFolders: ['Groups', 'Family'] });
  d.rootFolder = async () => 'ROOT';
  const file = (id, name, parent, modifiedTime) => ({ id, name, parents: [parent], modifiedTime, mimeType: 'image/jpeg' });
  const everything = [
    file('g1', '20-12-01_image_1.jpg', 'DAY1', '2026-12-01T01:00:00Z'), // this group's day folder
    file('g2', 'menu.pdf', 'ROOT', '2026-12-02T01:00:00Z'), // this group's root
    file('g3', 'notes.md', 'DAY1', '2026-12-03T01:00:00Z'),
    file('p1', 'my-passport.jpg', 'PERSONAL_DAY', '2026-12-10T01:00:00Z'), // the host's personal archive
    file('h1', '2026-12-09_08-00-00_bp.jpg', 'HEALTH', '2026-12-09T01:00:00Z'), // the group's health folder
  ];
  const calls = [];
  d.drive = {
    files: {
      // A small Drive: folder listing, "in parents" (OR'ed), "name contains", "fullText contains".
      list: async ({ q }) => {
        calls.push(q);
        if (q.includes("'ROOT' in parents and mimeType = ")) return { data: { files: [{ id: 'DAY1', name: '2026-12-01' }, { id: 'DATA', name: '_data' }] } };
        const parents = [...q.matchAll(/'([^']+)' in parents/g)].map((m) => m[1]);
        const names = [...q.matchAll(/name contains '([^']+)'/g)].map((m) => m[1].toLowerCase());
        const text = /fullText contains '([^']+)'/.exec(q)?.[1];
        // full text: the menu text is inside g1/g2, "passport" inside p1
        const files = everything.filter((f) => (!parents.length || parents.includes(f.parents[0]))
          && names.every((t) => f.name.toLowerCase().includes(t))
          && (!text || (text.includes('lunch') ? f.id.startsWith('g') : f.id === 'p1')));
        return { data: { files } };
      },
    },
  };
  d.calls = calls;
  return d;
}

test('recent files and file search stay inside this archive', async () => {
  const d = archiveWithFakeDrive();
  assert.deepEqual((await d.recentFiles(5)).map((f) => f.id), ['g2', 'g1']);
  assert.deepEqual((await d.findFiles('image')).map((f) => f.id), ['g1']);
  assert.deepEqual((await d.findFiles('passport')).map((f) => f.id), [], 'a personal file never shows in a group');
  assert.deepEqual((await d.findFiles('bp')).map((f) => f.id), [], 'a health photo never shows in the file tools');
  // full-text fallback: Drive finds text inside files anywhere; only ours are kept
  assert.deepEqual((await d.findFiles('lunch specials')).map((f) => f.id).sort(), ['g1', 'g2']);
  assert.ok(d.calls.every((q) => q.includes("'ROOT' in parents")), 'every query is limited to this archive');
});
