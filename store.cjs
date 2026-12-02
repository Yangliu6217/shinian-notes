const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { gzipSync, gunzipSync } = require('node:zlib');

const MAGIC = Buffer.from('SHINIAN_BACKUP_1\n');
const ID = /^[a-zA-Z0-9_-]{1,80}$/;
const MAX_BACKUP_NOTES = 50000;
const MAX_BACKUP_JSON = 512 * 1024 * 1024;
const MAX_IMAGE = 25 * 1024 * 1024;
const hash = data => createHash('sha256').update(data).digest('hex');
const imageMime = data => {
  if (data.length > 8 && data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (data[0] === 255 && data[1] === 216 && data[2] === 255) return 'image/jpeg';
  if (data.subarray(0, 6).toString() === 'GIF87a' || data.subarray(0, 6).toString() === 'GIF89a') return 'image/gif';
  if (data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  throw new Error('请选择 JPG、PNG、WebP 或 GIF 图片。');
};
const cleanText = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';
function normalize(input) {
  if (!input || !ID.test(input.id || '')) throw new Error('笔记格式不正确。');
  if (!Array.isArray(input.blocks) || input.blocks.length > 2000) throw new Error('笔记内容格式不正确。');
  const blocks = input.blocks.map(block => {
    if (block.type === 'text') {
      if (block.text?.length > 1000000 || block.html?.length > 4000000) throw new Error('单个正文段落超出保存上限，可以保留窗口并拆分文本后重试。');
      return { id: ID.test(block.id || '') ? block.id : randomUUID(), type: 'text', text: cleanText(block.text, 1000000), ...(typeof block.html === 'string' ? { html: cleanText(block.html, 4000000) } : {}) };
    }
    if (block.type === 'image' && ID.test(block.mediaId || '')) return { id: ID.test(block.id || '') ? block.id : randomUUID(), type: 'image', mediaId: block.mediaId, caption: cleanText(block.caption, 2000) };
    throw new Error('笔记中有无法识别的内容。');
  });
  if (!blocks.length) blocks.push({ id: randomUUID(), type: 'text', text: '' });
  const tags = [...new Set((Array.isArray(input.tags) ? input.tags : []).map(tag => cleanText(tag, 30).trim()).filter(Boolean))].slice(0, 12);
  return { id: input.id, title: cleanText(input.title, 200), blocks, tags, favorite: Boolean(input.favorite) };
}
const bodyOf = blocks => blocks.map(block => block.type === 'text' ? block.text : block.caption).join('\n');
const titleOf = note => note.title.trim() || note.blocks.find(block => block.type === 'text' && block.text.trim())?.text.trim().split('\n')[0].slice(0, 40) || '未命名笔记';
const editableContent = ({title,blocks,tags,favorite})=>JSON.stringify([title,blocks,tags,favorite]);
function atomicWrite(file, data) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary,data,{flag:'wx',flush:true});
    fs.renameSync(temporary,file);
  } finally {
    fs.rmSync(temporary,{force:true});
  }
}

function noteFilter({query='', view='all', tag=''}) {
  const clauses = [view === 'trash' ? 'deleted IS NOT NULL' : 'deleted IS NULL'];
  const params = [];
  if (view === 'favorites') clauses.push('favorite=1');
  if (view === 'photos') clauses.push("EXISTS (SELECT 1 FROM json_each(notes.blocks) WHERE json_extract(value,'$.type')='image')");
  if (tag) {
    clauses.push('EXISTS (SELECT 1 FROM json_each(notes.tags) WHERE value=?)');
    params.push(tag);
  }
  for (const term of cleanText(query,300).trim().split(/\s+/).filter(Boolean).slice(0,10)) {
    clauses.push("(title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\')");
    const keyword = '%' + term.replace(/[\\%_]/g,'\\$&') + '%';
    params.push(keyword,keyword,keyword);
  }
  return { where:clauses.join(' AND '), params };
}

class NoteStore {
  constructor(directory) {
    this.directory = directory;
    this.mediaDirectory = path.join(directory, 'images');
    fs.mkdirSync(this.mediaDirectory, { recursive: true });
    this.db = new DatabaseSync(path.join(directory, 'notes.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY,title TEXT NOT NULL,blocks TEXT NOT NULL,body TEXT NOT NULL,tags TEXT NOT NULL,favorite INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL,updated INTEGER NOT NULL,deleted INTEGER,revision INTEGER NOT NULL DEFAULT 1);
      CREATE INDEX IF NOT EXISTS notes_updated ON notes(deleted,updated DESC);
      CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY,name TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,hash TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS media_cleanup (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS tag_history (tag TEXT PRIMARY KEY);
      INSERT OR IGNORE INTO tag_history SELECT value FROM notes,json_each(notes.tags) WHERE type='text';
      PRAGMA user_version=1;`);
    this.cleanupDeletedMedia();
  }
  get(id) {
    const row = this.db.prepare('SELECT * FROM notes WHERE id=?').get(id);
    if (!row) throw new Error('这篇笔记已不存在。');
    return { ...row, blocks: JSON.parse(row.blocks), tags: JSON.parse(row.tags), favorite: Boolean(row.favorite) };
  }
  list(options = {}) {
    const { where,params } = noteFilter(options);
    const rows = this.db.prepare(`SELECT * FROM notes WHERE ${where} ORDER BY ${options.view === 'trash' ? 'deleted' : 'updated'} DESC`).all(...params);
    return rows.map(row => {
      const note = { ...row, blocks: JSON.parse(row.blocks), tags: JSON.parse(row.tags), favorite: Boolean(row.favorite) };
      return { id: note.id, title: titleOf(note), excerpt: row.body.replace(/\s+/g, ' ').slice(0, 130), tags: note.tags, favorite: note.favorite, created: row.created, updated: row.updated, deleted: row.deleted, cover: note.blocks.find(block => block.type === 'image')?.mediaId || null, imageCount: note.blocks.filter(block => block.type === 'image').length };
    });
  }
  listPage(options = {}) {
    const { where,params } = noteFilter(options);
    const limit = Math.max(1,Math.min(100,Math.trunc(Number(options.limit)) || 60));
    const offset = Math.max(0,Math.trunc(Number(options.offset)) || 0);
    // Only selected rows cross IPC. SQLite computes the preview without
    // transferring the complete block JSON to the renderer.
    const displayTitle = `COALESCE(NULLIF(trim(title),''),(
      SELECT substr(substr(text,1,instr(text||char(10),char(10))-1),1,40)
      FROM (SELECT trim(json_extract(value,'$.text'),char(32)||char(10)||char(13)||char(9)) text
        FROM json_each(notes.blocks) WHERE json_extract(value,'$.type')='text')
      WHERE text<>'' LIMIT 1),'未命名笔记')`;
    const order = options.sort === 'title' ? 'displayTitle COLLATE NOCASE ASC'
      : options.sort === 'created' ? 'created DESC'
      : options.view === 'trash' ? 'deleted DESC' : 'updated DESC';
    const total = this.db.prepare(`SELECT count(*) n FROM notes WHERE ${where}`).get(...params).n;
    const page = options.sort === 'title' ? 'notes' : `(
      SELECT id,title,blocks,body,tags,favorite,created,updated,deleted
      FROM notes WHERE ${where} ORDER BY ${order},id LIMIT ? OFFSET ?
    ) AS notes`;
    const paging = options.sort === 'title' ? `WHERE ${where} ORDER BY ${order},id LIMIT ? OFFSET ?` : `ORDER BY ${order},id`;
    const rows = this.db.prepare(`SELECT id,${displayTitle} displayTitle,
      substr(body,1,220) excerpt,tags,favorite,created,updated,deleted,
      (SELECT json_extract(value,'$.mediaId') FROM json_each(blocks) WHERE json_extract(value,'$.type')='image' LIMIT 1) cover,
      (SELECT count(*) FROM json_each(blocks) WHERE json_extract(value,'$.type')='image') imageCount
      FROM ${page} ${paging}`)
      .all(...params,limit,offset)
      .map(({displayTitle,...row})=>({ ...row, title:displayTitle, excerpt:row.excerpt.replace(/\s+/g,' ').slice(0,130), tags:JSON.parse(row.tags), favorite:Boolean(row.favorite) }));
    return { rows,total };
  }
  stats() {
    const counts = this.db.prepare('SELECT COUNT(*) total,COALESCE(SUM(favorite),0) favorites FROM notes WHERE deleted IS NULL').get();
    const tags = this.db.prepare('SELECT value tag,COUNT(*) count FROM notes,json_each(notes.tags) WHERE notes.deleted IS NULL GROUP BY value ORDER BY count DESC,value').all();
    return { ...counts, trash: this.db.prepare('SELECT COUNT(*) count FROM notes WHERE deleted IS NOT NULL').get().count, tags };
  }
  create(input = {}, stableId = null) {
    const timestamp = Date.now();
    const note = normalize({ ...input, id: stableId || randomUUID(), blocks: input.blocks || [{ id: randomUUID(), type: 'text', text: '' }] });
    this.rememberTags(note.tags);
    this.db.prepare('INSERT INTO notes VALUES (?,?,?,?,?,?,?,?,NULL,1)').run(note.id, note.title, JSON.stringify(note.blocks), bodyOf(note.blocks), JSON.stringify(note.tags), Number(note.favorite), timestamp, timestamp);
    return this.get(note.id);
  }
  save(input) {
    const note = normalize(input);
    const current = this.get(note.id);
    if (current.deleted) throw new Error('请先恢复笔记，再进行编辑。');
    if (Number(input.revision) !== current.revision) throw new Error('笔记已在其他窗口更新，请重新打开后再编辑。');
    if (note.title === current.title && note.favorite === current.favorite && JSON.stringify(note.tags) === JSON.stringify(current.tags) && JSON.stringify(note.blocks) === JSON.stringify(current.blocks)) return current;
    for (const block of note.blocks) if (block.type === 'image' && !this.db.prepare('SELECT id FROM media WHERE id=?').get(block.mediaId)) throw new Error('图片尚未保存，请重试。');
    this.rememberTags(note.tags);
    this.db.prepare('UPDATE notes SET title=?,blocks=?,body=?,tags=?,favorite=?,updated=?,revision=revision+1 WHERE id=?').run(note.title, JSON.stringify(note.blocks), bodyOf(note.blocks), JSON.stringify(note.tags), Number(note.favorite), Date.now(), note.id);
    const retainedImages = new Set(note.blocks.filter(block=>block.type==='image').map(block=>block.mediaId));
    for(const block of current.blocks) {
      if(block.type==='image' && !retainedImages.has(block.mediaId)) {
        this.setSetting('unattached:'+block.mediaId,Date.now());
      }
    }
    return this.get(note.id);
  }
  discardUntouched(id) {
    if (this.getSetting('draft:'+id)) return false;
    return this.db.prepare("DELETE FROM notes WHERE id=? AND revision=1 AND title='' AND body='' AND tags='[]' AND favorite=0 AND deleted IS NULL AND json_array_length(blocks)=1 AND json_extract(blocks,'$[0].type')='text' AND json_extract(blocks,'$[0].html') IS NULL").run(id).changes === 1;
  }
  setDeleted(id, deleted) {
    const current = this.get(id);
    if (Boolean(current.deleted) === deleted) return current;
    this.db.prepare('UPDATE notes SET deleted=?,updated=?,revision=revision+1 WHERE id=?').run(deleted ? Date.now() : null, Date.now(), id);
    return this.get(id);
  }
  permanentlyDelete(id) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const note = this.get(id);
      if (note.deleted == null) throw new Error('只有「最近删除」中的笔记可以彻底删除。');
      const images = new Set(note.blocks.filter(block => block.type === 'image').map(block => block.mediaId));
      this.db.prepare('DELETE FROM notes WHERE id=?').run(id);
      for (const mediaId of images) {
        if (!ID.test(mediaId) || this.mediaReferenced(mediaId,id)) continue;
        this.db.prepare('DELETE FROM media WHERE id=?').run(mediaId);
        this.db.prepare('INSERT OR IGNORE INTO media_cleanup VALUES (?)').run(mediaId);
      }
      this.db.prepare("DELETE FROM settings WHERE key='lastNote' AND value=?").run(id);
      this.db.prepare('DELETE FROM settings WHERE key=?').run('draft:'+id);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return { pendingImages: this.cleanupDeletedMedia() };
  }
  mediaReferenced(id, omitDraft = '') {
    const note = this.db.prepare("SELECT 1 FROM notes,json_each(notes.blocks) AS block WHERE json_extract(block.value,'$.type')='image' AND json_extract(block.value,'$.mediaId')=? LIMIT 1").get(id);
    return Boolean(note || this.db.prepare(`
      SELECT 1 FROM settings,json_each(settings.value,'$.blocks') AS block
      WHERE settings.key LIKE 'draft:%' AND settings.key<>? AND json_extract(block.value,'$.mediaId')=? LIMIT 1
    `).get('draft:'+omitDraft,id));
  }
  collectOrphanedMedia(protectedIds, now = Date.now()) {
    const protectedMedia = new Set(protectedIds);
    const expired = this.db.prepare("SELECT key FROM settings WHERE key LIKE 'unattached:%' AND CAST(value AS INTEGER)<=?")
      .all(now-7*24*60*60*1000);
    if (!expired.length) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const {key} of expired) {
        const id = key.slice('unattached:'.length);
        if (protectedMedia.has(id)) continue;
        if (ID.test(id) && !this.mediaReferenced(id)) {
          this.db.prepare('DELETE FROM media WHERE id=?').run(id);
          this.db.prepare('INSERT OR IGNORE INTO media_cleanup VALUES (?)').run(id);
        }
        this.db.prepare('DELETE FROM settings WHERE key=?').run(key);
      }
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    this.cleanupDeletedMedia();
  }
  cleanupDeletedMedia() {
    // The queue is committed with the note deletion. A locked image can be
    // retried on the next launch without making a successful deletion fail.
    for (const { id } of this.db.prepare('SELECT id FROM media_cleanup').all()) {
      if (!ID.test(id)) continue;
      try {
        // An imported backup may have restored this image in the meantime.
        if (!this.db.prepare('SELECT 1 FROM media WHERE id=?').get(id)) {
          fs.rmSync(path.join(this.mediaDirectory, id), { force: true });
        }
        this.db.prepare('DELETE FROM media_cleanup WHERE id=?').run(id);
      } catch { /* Keep the entry for a later retry. */ }
    }
    return this.db.prepare('SELECT COUNT(*) count FROM media_cleanup').get().count;
  }
  addImage(bytes, name) {
    const data = Buffer.from(bytes);
    if (!data.length || data.length > MAX_IMAGE) throw new Error('单张图片需小于 25 MB。');
    const mime = imageMime(data);
    const digest = hash(data);
    const existing = this.db.prepare('SELECT * FROM media WHERE hash=?').get(digest);
    if (existing && fs.existsSync(path.join(this.mediaDirectory, existing.id))) return existing;
    const id = randomUUID();
    const file = path.join(this.mediaDirectory,id);
    atomicWrite(file,data);
    try {
      this.db.prepare('INSERT INTO media VALUES (?,?,?,?,?)').run(id, cleanText(name, 200) || '图片', mime, data.length, digest);
    } catch (error) {
      fs.rmSync(file,{force:true});
      throw error;
    }
    this.setSetting('unattached:'+id,Date.now());
    return { id, name, mime, size: data.length };
  }
  imagePath(id) {
    if (!ID.test(id || '') || !this.db.prepare('SELECT id FROM media WHERE id=?').get(id)) throw new Error('找不到图片。');
    return path.join(this.mediaDirectory, id);
  }
  exportBackup(file) {
    if (this.db.prepare('SELECT count(*) AS n FROM notes').get().n > MAX_BACKUP_NOTES) throw new Error('笔记数量超过此版本可恢复的备份上限。');
    const notes = this.db.prepare('SELECT * FROM notes').all().map(row => ({ ...row, blocks: JSON.parse(row.blocks), tags: JSON.parse(row.tags) }));
    const referenced = new Set(notes.flatMap(note => note.blocks.filter(block => block.type === 'image').map(block => block.mediaId)));
    const media = [...referenced].map(id => {
      const entry = this.db.prepare('SELECT * FROM media WHERE id=?').get(id);
      if (!entry) throw new Error('有图片缺失，备份未完成。');
      const bytes = fs.readFileSync(this.imagePath(id));
      if (hash(bytes) !== entry.hash) throw new Error('有图片文件损坏，备份未完成。');
      return { ...entry, data: bytes.toString('base64') };
    });
    const json = JSON.stringify({ app: 'shinian', version: 1, exportedAt: new Date().toISOString(), notes, media, tagHistory:this.listTags() });
    if (Buffer.byteLength(json) > MAX_BACKUP_JSON) throw new Error('资料超过此版本可恢复的备份大小上限。');
    const data = Buffer.concat([MAGIC, gzipSync(Buffer.from(json), {level:6})]);
    atomicWrite(file,data);
    return { count: notes.length, images: media.length, bytes: data.length };
  }
  importBackup(file) {
    const bytes = fs.readFileSync(file);
    if (!bytes.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('请选择拾念导出的 .shinian 备份文件。');
    let payload;
    try { payload = JSON.parse(gunzipSync(bytes.subarray(MAGIC.length), { maxOutputLength: MAX_BACKUP_JSON }).toString('utf8')); } catch { throw new Error('备份文件损坏或超过 512 MB 解压限制。'); }
    if (payload?.app !== 'shinian' || payload.version !== 1 || !Array.isArray(payload.notes) || !Array.isArray(payload.media) || payload.notes.length > MAX_BACKUP_NOTES) throw new Error('不支持这个备份格式。');
    const incoming = payload.notes.map(raw => {
      const note = normalize(raw);
      if (!Number.isSafeInteger(raw.created) || !Number.isSafeInteger(raw.updated)) throw new Error('备份中的时间格式不正确。');
      return { ...note, created: raw.created, updated: raw.updated, deleted: Number.isSafeInteger(raw.deleted) ? raw.deleted : null };
    });
    const seen = new Set();
    const media = payload.media.map(raw => {
      if (!ID.test(raw.id || '') || seen.has(raw.id) || typeof raw.data !== 'string' || raw.data.length > MAX_IMAGE * 1.4) throw new Error('备份中的图片格式不正确。');
      seen.add(raw.id);
      const data = Buffer.from(raw.data, 'base64');
      if (!data.length || data.length > MAX_IMAGE || hash(data) !== raw.hash) throw new Error('备份中的图片校验失败。');
      return { id: raw.id, name: cleanText(raw.name, 200), mime: imageMime(data), size: data.length, hash: hash(data), data };
    });
    for (const note of incoming) for (const block of note.blocks) if (block.type === 'image' && !seen.has(block.mediaId)) throw new Error('备份缺少笔记引用的图片。');
    let count = 0, kept = 0;
    const mapping = new Map();
    const written = [];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if(Array.isArray(payload.tagHistory)) {
        this.rememberTags(payload.tagHistory.map(tag=>cleanText(tag,30).trim()).filter(Boolean));
      }
      for (const entry of media) {
        const current = this.db.prepare('SELECT * FROM media WHERE id=?').get(entry.id);
        const id = current && current.hash !== entry.hash ? randomUUID() : entry.id;
        mapping.set(entry.id, id);
        const target = path.join(this.mediaDirectory, id);
        if (!fs.existsSync(target) || hash(fs.readFileSync(target)) !== entry.hash) {
          atomicWrite(target,entry.data);
          if (!current || id!==entry.id) written.push(target);
        }
        this.db.prepare('INSERT OR REPLACE INTO media VALUES (?,?,?,?,?)').run(id, entry.name, entry.mime, entry.size, entry.hash);
      }
      for (const note of incoming) {
        const current = this.db.prepare('SELECT updated,revision FROM notes WHERE id=?').get(note.id);
        if (current && current.updated >= note.updated) { kept++; continue; }
        this.rememberTags(note.tags);
        note.blocks = note.blocks.map(block => block.type === 'image' ? { ...block, mediaId: mapping.get(block.mediaId) } : block);
        this.db.prepare('INSERT OR REPLACE INTO notes VALUES (?,?,?,?,?,?,?,?,?,?)').run(note.id, note.title, JSON.stringify(note.blocks), bodyOf(note.blocks), JSON.stringify(note.tags), Number(note.favorite), note.created, note.updated, note.deleted, (current?.revision || 0) + 1);
        count++;
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      for (const file of written) if (fs.existsSync(file)) fs.unlinkSync(file);
      throw error;
    }
    return { count, images: media.length, kept };
  }
  getSetting(key) { return this.db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value; }
  writeDraft(input) {
    const note = normalize(input);
    if (!Number.isSafeInteger(input.revision)) throw new Error('草稿版本无效。');
    this.setSetting('draft:'+note.id,JSON.stringify({...note,revision:input.revision}));
  }
  clearDraft(id, expected) {
    this.db.prepare('DELETE FROM settings WHERE key=? AND value=?').run('draft:'+id,expected);
  }
  saveDraft(input) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const raw = this.getSetting('draft:'+input.id);
      const saved = this.save(input);
      if (raw && editableContent(JSON.parse(raw)) === editableContent(saved)) this.clearDraft(saved.id,raw);
      this.db.exec('COMMIT');
      return saved;
    } catch(error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  recoverDraft(id, legacy) {
    const key = 'draft:'+id;
    const raw = this.getSetting(key);
    const draft = raw ? JSON.parse(raw) : legacy;
    if (!draft || draft.id !== id || !Number.isSafeInteger(draft.revision)) return null;
    const current = this.get(id);
    if (editableContent(current) === editableContent(draft)) {
      if (raw) this.clearDraft(id,raw);
      return null;
    }
    if (!current.deleted && current.revision === draft.revision) return {note:draft};
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const recovered = this.create({...draft,title:('恢复的草稿 · '+(draft.title || '未命名笔记')).slice(0,200)});
      if (raw) this.clearDraft(id,raw);
      this.db.exec('COMMIT');
      return {copyId:recovered.id};
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  rememberTags(tags) {
    const insert = this.db.prepare('INSERT OR IGNORE INTO tag_history VALUES (?)');
    for (const tag of tags) insert.run(tag);
  }
  listTags() { return this.db.prepare('SELECT tag FROM tag_history ORDER BY tag COLLATE NOCASE').all().map(row => row.tag); }
  setSetting(key, value) { this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(key, String(value)); }
  close() { this.db.close(); }
}
module.exports = { NoteStore, imageMime };
