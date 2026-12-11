// Tests for js/server/spaceBackup.js: retention selection, ID masking and a full
// backup run against a fake Drive (no Google, no Firestore).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const b = require('../js/server/spaceBackup.js');

const tag = (slug) => ({ ayushaBackup: '1', space: slug });
const file = (i, slug = 'pandya-family', extra = {}) => ({
  id: `f${i}`,
  name: `ayusha-backup-${slug}-x${i}.json`,
  mimeType: 'application/json',
  createdTime: new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString(),
  appProperties: tag(slug),
  ...extra
});

// Retention: keep the newest 30, delete the rest (oldest first out).
const files = Array.from({ length: 35 }, (_, i) => file(i));
const del = b.selectBackupsToDelete(files, { slug: 'pandya-family' });
assert.deepEqual(del.sort(), ['f0', 'f1', 'f2', 'f3', 'f4'].sort());
assert.deepEqual(b.selectBackupsToDelete(files.slice(0, 30), { slug: 'pandya-family' }), [], '30 files: nothing deleted');
assert.deepEqual(b.selectBackupsToDelete(files, { slug: 'pandya-family', keep: 33 }).sort(), ['f0', 'f1']);
// Order of input does not matter.
assert.deepEqual(b.selectBackupsToDelete([...files].reverse(), { slug: 'pandya-family' }).sort(), del.sort());

// Never select files the app did not tag, of another space, or not backups.
const foreign = [
  file(100, 'pandya-family', { appProperties: undefined }),
  file(101, 'pandya-family', { appProperties: { ayushaBackup: '0', space: 'pandya-family' } }),
  file(102, 'sharma-family'),
  file(103, 'pandya-family', { name: 'my-notes.json' }),
  file(104, 'pandya-family', { mimeType: 'application/pdf' })
].map(f => ({ ...f, createdTime: '2020-01-01T00:00:00Z' }));
const mixed = b.selectBackupsToDelete([...files, ...foreign], { slug: 'pandya-family' });
assert.deepEqual(mixed.sort(), del.sort(), 'only app-made backups of this space are ever deleted');
assert.deepEqual(b.selectBackupsToDelete([], { slug: 'x' }), []);
assert.deepEqual(b.selectBackupsToDelete(null, { slug: 'x' }), []);
assert.deepEqual(b.selectBackupsToDelete(files, { slug: 'pandya-family', keep: 0 }).length, 5, 'a bad keep falls back to 30');
assert.deepEqual(b.selectBackupsToDelete(files, { slug: 'pandya-family', keep: 1 }).length, 34);

// Due check.
const now = Date.parse('2026-12-11T10:00:00Z');
assert.equal(b.isBackupDue({ refresh_token: 't' }, now), true);
assert.equal(b.isBackupDue({ refresh_token: 't', lastBackupAt: '2026-12-11T02:00:00Z' }, now), false);
assert.equal(b.isBackupDue({ refresh_token: 't', lastBackupAt: '2026-12-10T09:00:00Z' }, now), true);
assert.equal(b.isBackupDue({ refresh_token: 't', tokenExpired: true }, now), false);
assert.equal(b.isBackupDue({}, now), false);

// Masking: no full ID survives, wherever it sits.
const payload = {
  'chm-children': JSON.stringify([{ id: 'c1', name: 'A', idNumber: '1234 5678 9012', insurance: [{ id: 'i1', number: 'PMJAY998877' }] }]),
  'chm-deleted': JSON.stringify([{ key: 'chm-children', recordId: 'c2', snapshot: { idNumber: '999988887777' } }]),
  'chm-growth': JSON.stringify([{ childId: 'c1', weight: 20 }]),
  'chm-org-name': 'Pandya Family',
  'chm-empty': null
};
const doc = b.buildBackupDocument('pandya-family', 'Pandya Family', payload, new Date('2026-12-11T10:00:00Z'));
const text = JSON.stringify(doc);
assert.ok(!text.includes('5678'), 'Aadhaar middle digits hidden');
assert.ok(!text.includes('PMJAY99'), 'insurance hidden');
assert.ok(!text.includes('99998888'), 'nested snapshot hidden');
assert.ok(text.includes('9012') && text.includes('8877'), 'last four kept');
assert.equal(doc.records['chm-growth'][0].weight, 20);
assert.equal(doc.records['chm-org-name'], 'Pandya Family');
assert.equal(doc.space.slug, 'pandya-family');
assert.equal(b.backupFileName('pandya-family', new Date('2026-12-11T10:00:00.123Z')), 'ayusha-backup-pandya-family-2026-12-11T10-00-00Z.json');

// Full run against a fake Drive.
const store = { 'pandya-family': { refresh_token: 'fake', documentsRootFolderId: 'root1' } };
const drive = {
  files: {
    stored: files.map(f => ({ ...f, parents: ['bk'] })),
    deleted: [],
    async get({ fileId }) { return { data: { id: fileId, trashed: false } }; },
    async create({ requestBody, media }) {
      let body = '';
      for await (const chunk of media.body) body += chunk;
      this.lastBody = body;
      const f = { id: 'new', ...requestBody, createdTime: '2027-01-01T00:00:00Z' };
      this.stored.push(f);
      return { data: { id: 'new', webViewLink: 'https://drive.example/new' } };
    },
    async list() { return { data: { files: this.stored } }; },
    async delete({ fileId }) { this.deleted.push(fileId); }
  }
};
const result = await b.backupSpace('pandya-family', 'Pandya Family', {
  getClient: async () => ({}),
  drive,
  readPayload: async () => payload,
  loadIntegration: async s => JSON.parse(JSON.stringify(store[s] || {})),
  saveIntegration: async (s, d) => { store[s] = d; return true; },
  findOrCreateFolder: async (auth, name, parent) => {
    assert.equal(name, 'Ayusha backups'); assert.equal(parent, 'root1');
    return { id: 'bk', webViewLink: 'https://drive.example/bk' };
  },
  now: () => new Date('2027-01-01T00:00:00Z')
});
assert.equal(result.fileId, 'new');
assert.equal(result.deleted, 6, '36 backups -> 30 kept');
assert.ok(!drive.files.deleted.includes('new'));
assert.ok(!drive.files.lastBody.includes('5678'));
assert.equal(store['pandya-family'].lastBackupFileId, 'new');
assert.equal(store['pandya-family'].lastBackupAt, '2027-01-01T00:00:00.000Z');
assert.equal(store['pandya-family'].refresh_token, 'fake', 'connection kept');

await assert.rejects(() => b.backupSpace('nobody', 'X', {
  getClient: async () => null, loadIntegration: async () => ({}), saveIntegration: async () => true,
  findOrCreateFolder: async () => ({}), readPayload: async () => ({})
}), /not connected/);

console.log('space backup: checks passed');
