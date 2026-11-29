'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

const SRC = path.join(__dirname, '..', 'src');

const Deflate = require(path.join(SRC, 'taiwu-deflate.js'));
const Wire = require(path.join(SRC, 'taiwu-wire.js'));
const Codec = require(path.join(SRC, 'taiwu-codec.js'));
const Core = require(path.join(SRC, 'editor-core.js'));
const Catalog = require(path.join(SRC, 'catalog-data.js'));

// ---------------------------------------------------------------------------
// tiny harness
// ---------------------------------------------------------------------------
let passed = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok   ' + name);
  } catch (err) {
    failures.push({ name, err });
    console.log('  FAIL ' + name + '\n        ' + (err && err.stack ? err.stack.split('\n').slice(0, 4).join('\n        ') : err));
  }
}
function eq(a, b, msg) { assert.strictEqual(a, b, msg); }
function ok(v, msg) { assert.ok(v, msg); }
function deepEq(a, b, msg) { assert.deepStrictEqual(a, b, msg); }

// ===========================================================================
// SECTION 1 — taiwu-deflate.js
// ===========================================================================
console.log('\n[Section 1] taiwu-deflate.js');

test('calculateCRC32("123456789") === 0xCBF43926', () => {
  const out = Deflate.calculateCRC32(Buffer.from('123456789', 'utf8'));
  eq(out >>> 0, 0xCBF43926);
});

test('calculateCRC32(empty) === 0', () => {
  eq(Deflate.calculateCRC32(new Uint8Array(0)) >>> 0, 0);
});

test('ByteWriter / ByteReader primitive roundtrip', () => {
  const w = new Deflate.ByteWriter();
  w.writeU8(0x12);
  w.writeU16(0xabcd);
  w.writeI32(-123456789);
  w.writeU32(0xdeadbeef);
  w.writeI64(-9876543210123);
  w.writeU64Str('18446744073709551615');
  w.writeU16String('hello 태오');
  w.writeI32String('world 회권');
  const buf = w.toUint8Array();
  ok(buf instanceof Uint8Array, 'toUint8Array returns Uint8Array');

  const r = new Deflate.ByteReader(buf);
  eq(r.readU8(), 0x12);
  eq(r.readU16(), 0xabcd);
  eq(r.readI32(), -123456789);
  eq(r.readU32(), 0xdeadbeef);
  eq(Number(r.readI64()), -9876543210123);
  eq(String(r.readU64Str()), '18446744073709551615');
  eq(r.readU16String(), 'hello 태오');
  eq(r.readI32String(), 'world 회권');
});

test('ByteWriter / ByteReader at arbitrary offsets do not bleed', () => {
  const w = new Deflate.ByteWriter();
  for (let i = 0; i < 8; i++) w.writeU8(i * 3);
  w.writeU16(0x0102);
  w.writeI32String('xyz');
  const buf = w.toUint8Array();
  const r = new Deflate.ByteReader(buf);
  r.skip ? r.skip(0) : null;
  for (let i = 0; i < 8; i++) eq(r.readU8(), i * 3);
  eq(r.readU16(), 0x0102);
  eq(r.readI32String(), 'xyz');
});

test('deflateRaw / inflateRaw Node roundtrip', () => {
  const payload = Buffer.from('The quick brown fox jumps over the lazy dog. '.repeat(20), 'utf8');
  const packed = Deflate.deflateRaw(payload);
  ok(packed instanceof Uint8Array, 'deflateRaw → Uint8Array');
  ok(packed.length < payload.length, 'compressed smaller than input');
  const back = Deflate.inflateRaw(packed);
  ok(Buffer.from(back).equals(payload), 'inflateRaw(deflateRaw(x)) === x');
});

test('deflateRaw / inflateRaw empty + binary payloads', () => {
  const empty = Deflate.deflateRaw(new Uint8Array(0));
  eq(Buffer.from(Deflate.inflateRaw(empty)).length, 0);

  const bin = new Uint8Array(4096);
  for (let i = 0; i < bin.length; i++) bin[i] = (i * 37 + 11) & 0xff;
  const back = Deflate.inflateRaw(Deflate.deflateRaw(bin));
  ok(Buffer.from(back).equals(Buffer.from(bin)), 'binary roundtrip');
});

test('browser fallback sandbox: TaiwuDeflate.deflateRaw / inflateRaw + zlib interop', () => {
  const src = fs.readFileSync(path.join(SRC, 'taiwu-deflate.js'), 'utf8');
  const sandbox = {
    // deliberately absent: process, require, Buffer, module, exports
    console: { log() {}, warn() {}, error() {} },
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'taiwu-deflate.js' });

  ok(sandbox.TaiwuDeflate, 'sandbox exposes TaiwuDeflate');
  ok(typeof sandbox.TaiwuDeflate.deflateRaw === 'function', 'sandbox deflateRaw is fn');
  ok(typeof sandbox.TaiwuDeflate.inflateRaw === 'function', 'sandbox inflateRaw is fn');

  const payload = Buffer.from('browser-fallback interop 순수 자바스크립트 압축 테스트 '.repeat(18), 'utf8');

  // (a) sandbox deflate → zlib.inflateRawSync
  const packed = Buffer.from(sandbox.TaiwuDeflate.deflateRaw(payload));
  const zlibInflated = zlib.inflateRawSync(packed);
  ok(zlibInflated.equals(payload), 'sandbox deflateRaw output inflates with zlib.inflateRawSync');

  // (b) zlib.deflateRawSync → sandbox inflate
  const zpacked = zlib.deflateRawSync(payload);
  const sandboxInflated = Buffer.from(sandbox.TaiwuDeflate.inflateRaw(zpacked));
  ok(sandboxInflated.equals(payload), 'sandbox inflateRaw accepts zlib.deflateRawSync output');

  // (c) sandbox → sandbox roundtrip
  const round = Buffer.from(sandbox.TaiwuDeflate.inflateRaw(sandbox.TaiwuDeflate.deflateRaw(payload)));
  ok(round.equals(payload), 'sandbox roundtrip');
});

// ===========================================================================
// SECTION 2 — taiwu-wire.js / taiwu-codec.js
// SECTION 2: Codec / Wire / Catalog
console.log('\n[Section 2] taiwu-wire.js + taiwu-codec.js');

test('Codec.createDemoSaveBundle returns buffers', () => {
  ok(typeof Codec.createDemoSaveBundle === 'function', 'Codec.createDemoSaveBundle is function');
  const b = Codec.createDemoSaveBundle();
  ok(b.globalSav instanceof Uint8Array, 'globalSav is Uint8Array');
  ok(b.localSav instanceof Uint8Array, 'localSav is Uint8Array');
  ok(b.globalSav.length > 0 && b.localSav.length > 0, 'both buffers non-empty');
});

test('Codec parser round-trips strict CRC & preserves workingDb', () => {
  const { globalSav, localSav } = Codec.createDemoSaveBundle();
  const single = Codec.parseArchive(globalSav, { strictCrc: true });
  const out = Codec.serializeArchive(single);
  ok(out instanceof Uint8Array && out.length > 0, 'serialized global');
  Codec.parseArchive(out, { strictCrc: true });

  const singleL = Codec.parseArchive(localSav, { strictCrc: true });
  const outL = Codec.serializeArchive(singleL);
  const reL = Codec.parseArchive(outL, { strictCrc: true });
  ok(reL.workingDbBytes instanceof Uint8Array && reL.workingDbBytes.length === singleL.workingDbBytes.length, 'workingDbBytes preserved');
});

test('Wire.validateArchiveBytes ok & rejects 1-byte corruption', () => {
  const { globalSav, localSav } = Codec.createDemoSaveBundle();
  const r = Wire.validateArchiveBytes(globalSav, localSav);
  eq(r.ok, true, 'validateArchiveBytes returns ok:true');

  const badH = Uint8Array.from(localSav);
  badH[10] ^= 0xff;
  assert.throws(() => Codec.parseArchive(badH, { strictCrc: true }));
  eq(Wire.validateArchiveBytes(globalSav, badH).ok, false, 'corrupt header fails validation');

  const badC = Uint8Array.from(localSav);
  badC[badC.length - 10] ^= 0xff;
  assert.throws(() => Codec.parseArchive(badC, { strictCrc: true }));
  eq(Wire.validateArchiveBytes(globalSav, badC).ok, false, 'corrupt content fails validation');
});

test('decode/apply model round-trip persists mutations', () => {
  const { globalSav, localSav } = Codec.createDemoSaveBundle();
  const pG = Codec.parseArchive(globalSav, { strictCrc: true });
  const pL = Codec.parseArchive(localSav, { strictCrc: true });
  const model = Codec.decodeArchiveModel(pG, pL);
  ok(model && Array.isArray(model.characters) && model.characters.length >= 3, '3 demo characters');
  ok(Array.isArray(model.combatSkills) && model.combatSkills.length > 0, 'has combatSkills');

  model.characters[0].resources[6] = 777;
  model.characters[0]._dirty = true;
  model.taiwu.legacyPoint = 42;
  model.combatSkills[0].readingState = 3;
  model.combatSkills[0]._dirty = true;
  model.world.currDate = 12345;

  Codec.applyModelToParsed(pG, pL, model);
  const g2 = Codec.serializeArchive(pG);
  const l2 = Codec.serializeArchive(pL);

  const pG2 = Codec.parseArchive(g2, { strictCrc: true });
  const pL2 = Codec.parseArchive(l2, { strictCrc: true });
  const m2 = Codec.decodeArchiveModel(pG2, pL2);
  eq(m2.characters[0].resources[6], 777, 'resources[6] persisted');
  eq(m2.taiwu.legacyPoint, 42, 'legacyPoint persisted');
  eq(m2.combatSkills[0].readingState, 3, 'readingState persisted');
  eq(m2.world.currDate, 12345, 'currDate persisted');
});

// SECTION 3: editor-core.js + catalog-data.js
console.log('\n[Section 3] editor-core.js + catalog-data.js');

test('Catalog collections are non-empty plain objects & pure Korean', () => {
  ok(Catalog && typeof Catalog === 'object', 'Catalog is object');
  for (const k of ['organizations', 'features', 'combatSkills', 'items']) {
    ok(Catalog[k] && typeof Catalog[k] === 'object' && !Array.isArray(Catalog[k]), k + ' is plain object');
    ok(Object.keys(Catalog[k]).length > 0, k + ' non-empty');
  }
  const probe = JSON.stringify(Catalog);
  ok(!/[\u4e00-\u9fff]/.test(probe), 'Catalog has zero Hanzi');
  ok(!/<[^>]+>/.test(probe), 'Catalog has zero <...> tags');
});

test('Core.createSession + loadDemo + getSummary pure Korean', () => {
  const s = Core.createSession(Catalog).loadDemo();
  const sum = s.getSummary();
  ok(sum && sum.heroName && !/[\u4e00-\u9fff]/.test(JSON.stringify(sum)), 'summary valid & pure Korean');
  const list = s.listCharacters('', false);
  ok(Array.isArray(list) && list.length >= 3, 'characters list non-empty');
  ok(s.getCharacterDetail(1) != null, 'detail for id 1 exists');
});

test('All 4 presets + computeDiff', () => {
  const presets = ['hero_max_stats', 'heal_cleanse', 'resources_abundant', 'skills_complete'];
  for (const p of presets) {
    const s = Core.createSession(Catalog).loadDemo();
    const r = s.applyPreset(p, 1);
    ok(r && r.ok !== false, 'preset ' + p + ' applied');
  }
  const s = Core.createSession(Catalog).loadDemo();
  s.applyPreset('hero_max_stats', 1);
  const d = s.computeDiff();
  ok(Array.isArray(d) && d.length > 0, 'computeDiff non-empty');
});

test('add/removeCharacterFeature & add/removeInventoryItem', () => {
  const s = Core.createSession(Catalog).loadDemo();
  const fid = Number(Object.keys(Catalog.features).slice(-1)[0]);
  s.addCharacterFeature(1, fid);
  ok(s.getCharacterDetail(1).features.some((f) => Number(f.id) === fid), 'feature added');
  s.removeCharacterFeature(1, fid);
  ok(!s.getCharacterDetail(1).features.some((f) => Number(f.id) === fid), 'feature removed');

  const beforeLen = s.getCharacterDetail(1).inventory.length;
  s.addInventoryItem(1, 5, 1, 5);
  const invAfterAdd = s.getCharacterDetail(1).inventory;
  eq(invAfterAdd.length, beforeLen + 1, 'inventory item added');
  const addedId = invAfterAdd[invAfterAdd.length - 1].id;
  s.removeInventoryItem(1, addedId);
  eq(s.getCharacterDetail(1).inventory.length, beforeLen, 'inventory item removed');
});

test('exportJsonSnapshot & exportBuffers roundtrip', () => {
  const s = Core.createSession(Catalog).loadDemo();
  s.applyPreset('resources_abundant', 1);
  const snap = s.exportJsonSnapshot();
  ok(typeof snap === 'string' && snap.length > 10, 'snapshot exported');
  const sSnap = Core.createSession(Catalog).loadDemo();
  sSnap.importJsonSnapshot(snap);
  eq(sSnap.model.taiwu.legacyPoint, s.model.taiwu.legacyPoint, 'snapshot restored legacyPoint');

  const bufs = s.exportBuffers();
  ok(bufs.globalSav instanceof Uint8Array && bufs.localSav instanceof Uint8Array, 'exportBuffers ok');
  const s2 = Core.createSession(Catalog).loadBuffers(bufs.globalSav, bufs.localSav);
  eq(s2.getCharacterDetail(1).resources[6], 999999, 'silver persisted after reload');
  eq(s2.model.taiwu.legacyPoint, 999999, 'legacyPoint persisted after reload');
  eq(s2.getSummary().heroName, s.getSummary().heroName, 'heroName persisted');
});

test('single local.sav, single global.sav, swapped order, and attach preserve edits', () => {
  const { globalSav, localSav } = Codec.createDemoSaveBundle();
  eq(Core.detectArchiveKind(globalSav), 'global', 'detectArchiveKind T1G');
  eq(Core.detectArchiveKind(localSav), 'local', 'detectArchiveKind T1L');

  // 1) local.sav only (passed as 1st arg or 2nd arg)
  const sLocalOnly = Core.createSession(Catalog).loadBuffers(localSav, null);
  eq(sLocalOnly.getSummary().hasLocal, true, 'local-only hasLocal');
  eq(sLocalOnly.getSummary().hasGlobal, false, 'local-only hasGlobal false');
  sLocalOnly.addCharacterFeature(1, 606);
  const outLocal = sLocalOnly.exportBuffers();
  eq(outLocal.globalSav, null, 'local-only export has null globalSav');
  ok(outLocal.localSav instanceof Uint8Array && outLocal.localSav.length > 0, 'local-only export localSav valid');
  const reloadLocal = Core.createSession(Catalog).loadBuffers(null, outLocal.localSav);
  ok(reloadLocal.getCharacterDetail(1).featureIds.includes(606), 'added feature #606 persisted in local-only roundtrip');

  // 2) global.sav only
  const sGlobalOnly = Core.createSession(Catalog).loadBuffers(globalSav, null);
  eq(sGlobalOnly.getSummary().hasLocal, false, 'global-only hasLocal false');
  eq(sGlobalOnly.getSummary().hasGlobal, true, 'global-only hasGlobal true');
  sGlobalOnly.updateGlobal({ ownedChickens: [1, 2, 7] });
  const outGlobal = sGlobalOnly.exportBuffers();
  eq(outGlobal.localSav, null, 'global-only export has null localSav');
  ok(outGlobal.globalSav instanceof Uint8Array && outGlobal.globalSav.length > 0, 'global-only export globalSav valid');
  const reloadGlobal = Core.createSession(Catalog).loadBuffers(outGlobal.globalSav, null);
  deepEq(reloadGlobal.model.global.ownedChickens, [1, 2, 7], 'global-only mutation persisted');

  // 3) swapped order (localSav, globalSav)
  const sSwapped = Core.createSession(Catalog).loadBuffers(localSav, globalSav);
  eq(sSwapped.getSummary().hasLocal, true, 'swapped hasLocal');
  eq(sSwapped.getSummary().hasGlobal, true, 'swapped hasGlobal');
  ok(sSwapped.listCharacters('', false).length >= 3, 'swapped decoded characters');

  // 4) attachGlobalBuffer preserves pending local edits
  const sAttach = Core.createSession(Catalog).loadBuffers(null, localSav);
  sAttach.addCharacterFeature(1, 929);
  sAttach.attachGlobalBuffer(globalSav);
  eq(sAttach.getSummary().hasGlobal, true, 'attached global');
  ok(sAttach.getCharacterDetail(1).featureIds.includes(929), 'local edit preserved after attachGlobalBuffer');

  // 5) attachLocalBuffer preserves pending global edits
  const sAttach2 = Core.createSession(Catalog).loadBuffers(globalSav, null);
  sAttach2.updateGlobal({ ownedChickens: [9] });
  sAttach2.attachLocalBuffer(localSav);
  eq(sAttach2.getSummary().hasLocal, true, 'attached local');
  deepEq(sAttach2.model.global.ownedChickens, [9], 'global edit preserved after attachLocalBuffer');
});

test('Catalog includes all 955 features (#0..#954) with pure Korean metadata', () => {
  eq(Object.keys(Catalog.features).length, 955, '955 features in catalog');
  ok(Catalog.featureMeta && Object.keys(Catalog.featureMeta).length === 955, '955 featureMeta entries');
  eq(Catalog.features['0'], '공무유력', '#0 feature');
  eq(Catalog.features['606'], '의사', '#606 org feature');
  eq(Catalog.features['954'], '만귀유조', '#954 evil immortal feature');
});

test('independent exportLocalBuffer/exportGlobalBuffer preserve peer dirty state and edits', () => {
  const { globalSav, localSav } = Codec.createDemoSaveBundle();
  const s = Core.createSession(Catalog).loadBuffers(globalSav, localSav);
  eq(s.isLocalDirty(), false, 'initial local clean');
  eq(s.isGlobalDirty(), false, 'initial global clean');

  s.addCharacterFeature(1, 606);
  s.updateGlobal({ globalFlags: '42', ownedChickens: [1, 2, 7] });
  eq(s.isLocalDirty(), true, 'local dirty after feature add');
  eq(s.isGlobalDirty(), true, 'global dirty after updateGlobal');
  eq(s.getSummary().localDirty, true, 'summary localDirty true');
  eq(s.getSummary().globalDirty, true, 'summary globalDirty true');

  // Export local only -> clears localDirty, keeps globalDirty & global edits
  const outLocal = s.exportLocalBuffer();
  ok(outLocal instanceof Uint8Array && outLocal.length > 0, 'exportLocalBuffer returns Uint8Array');
  eq(s.isLocalDirty(), false, 'local clean after exportLocalBuffer');
  eq(s.isGlobalDirty(), true, 'global still dirty after exportLocalBuffer');
  eq(s.model.global.globalFlags, '42', 'pending globalFlags kept');
  deepEq(s.model.global.ownedChickens, [1, 2, 7], 'pending ownedChickens kept');

  const reLocal = Core.createSession(Catalog).loadBuffers(null, outLocal);
  ok(reLocal.getCharacterDetail(1).featureIds.includes(606), 'local export persisted #606');

  // Edit local again, then export global only -> clears globalDirty, keeps localDirty & local edits
  s.addCharacterFeature(1, 929);
  eq(s.isLocalDirty(), true, 'local dirty again');
  const outGlobal = s.exportGlobalBuffer();
  ok(outGlobal instanceof Uint8Array && outGlobal.length > 0, 'exportGlobalBuffer returns Uint8Array');
  eq(s.isGlobalDirty(), false, 'global clean after exportGlobalBuffer');
  eq(s.isLocalDirty(), true, 'local still dirty after exportGlobalBuffer');
  ok(s.getCharacterDetail(1).featureIds.includes(929), 'pending local edit kept after exportGlobalBuffer');

  const reGlobal = Core.createSession(Catalog).loadBuffers(outGlobal, null);
  eq(reGlobal.model.global.globalFlags, '42', 'global export persisted globalFlags');
  deepEq(reGlobal.model.global.ownedChickens, [1, 2, 7], 'global export persisted ownedChickens');
});

test('detachGlobalBuffer, updateGlobal validation, add/removeGlobalChicken, and attachLocalBuffer replacement', () => {
  const { globalSav, localSav } = Codec.createDemoSaveBundle();
  const s = Core.createSession(Catalog).loadBuffers(globalSav, localSav);
  const origAch = s.model.global.achievementsCount;

  assert.throws(() => s.updateGlobal({ globalFlags: '-1' }), 'reject negative globalFlags');
  assert.throws(() => s.updateGlobal({ globalFlags: '18446744073709551616' }), 'reject u64 overflow');
  assert.throws(() => s.updateGlobal({ globalFlags: 'abc' }), 'reject non-numeric globalFlags');
  assert.throws(() => s.updateGlobal({ ownedChickens: [40000] }), 'reject i16 overflow');

  s.updateGlobal({ globalFlags: '00099', ownedChickens: [3, 3, 5], achievementsCount: 999 });
  eq(s.model.global.globalFlags, '99', 'leading zeros normalized');
  deepEq(s.model.global.ownedChickens, [3, 5], 'duplicate chickens deduplicated');
  eq(s.model.global.achievementsCount, origAch, 'read-only achievementsCount preserved');

  s.addGlobalChicken('12');
  s.addGlobalChicken(12);
  deepEq(s.model.global.ownedChickens, [3, 5, 12], 'addGlobalChicken unique');
  s.removeGlobalChicken(5);
  deepEq(s.model.global.ownedChickens, [3, 12], 'removeGlobalChicken removes target');

  // Replace local while both loaded -> global edits preserved
  s.attachLocalBuffer(localSav);
  eq(s.getSummary().hasLocal, true, 'local replaced');
  eq(s.getSummary().hasGlobal, true, 'global kept on local replacement');
  eq(s.model.global.globalFlags, '99', 'globalFlags preserved on local replacement');
  deepEq(s.model.global.ownedChickens, [3, 12], 'ownedChickens preserved on local replacement');
  eq(s.isGlobalDirty(), true, 'globalDirty preserved on local replacement');

  // Detach global while local loaded -> local edit kept, global cleared
  s.addCharacterFeature(1, 606);
  s.detachGlobalBuffer();
  eq(s.getSummary().hasGlobal, false, 'global detached');
  eq(s.getSummary().hasLocal, true, 'local kept after detachGlobalBuffer');
  eq(s.isGlobalDirty(), false, 'globalDirty false after detach');
  eq(s.isLocalDirty(), true, 'localDirty kept after detach');
  ok(s.getCharacterDetail(1).featureIds.includes(606), 'local edit kept after detach');

  // Detach global when only global loaded -> session reset
  const sOnlyG = Core.createSession(Catalog).loadBuffers(globalSav, null);
  sOnlyG.detachGlobalBuffer();
  eq(sOnlyG.getSummary().hasGlobal, false, 'only-global detach hasGlobal false');
  eq(sOnlyG.getSummary().hasLocal, false, 'only-global detach hasLocal false');
  eq(sOnlyG.model, null, 'only-global detach resets model');
});

test('attachGlobalBuffer preserves pending local edits, resets clean baseline after detach, and works on empty session', () => {
  const { globalSav, localSav } = Codec.createDemoSaveBundle();
  const origLocalParsed = Codec.parseArchive(localSav, { strictCrc: true });

  // 1) local edited -> attachGlobalBuffer keeps #606, localDirty=true, globalDirty=false
  const s = Core.createSession(Catalog).loadBuffers(null, localSav);
  s.addCharacterFeature(1, 606);
  eq(s.isLocalDirty(), true, 'local dirty before attachGlobalBuffer');
  s.attachGlobalBuffer(globalSav);
  eq(s.getSummary().hasGlobal, true, 'global attached');
  ok(s.getCharacterDetail(1).featureIds.includes(606), 'local #606 preserved after attachGlobalBuffer');
  eq(s.isLocalDirty(), true, 'localDirty preserved after attachGlobalBuffer');
  eq(s.isGlobalDirty(), false, 'globalDirty false right after attachGlobalBuffer');

  // 2) exportLocalBuffer preserves untouched workingDbBytes and does not inject domain 0
  const outLocal = s.exportLocalBuffer();
  const reParsedL = Codec.parseArchive(outLocal, { strictCrc: true });
  eq(reParsedL.magic, 'T1L', 'exported local magic T1L');
  eq(reParsedL.workingDbBytes.length, origLocalParsed.workingDbBytes.length, 'workingDbBytes length preserved');
  ok(Buffer.from(reParsedL.workingDbBytes).equals(Buffer.from(origLocalParsed.workingDbBytes)), 'workingDbBytes byte-identical');

  // 3) detach -> re-attach global resets baseline so globalDirty is false
  s.updateGlobal({ globalFlags: '777' });
  eq(s.isGlobalDirty(), true, 'global dirty before detach');
  s.detachGlobalBuffer();
  eq(s.isGlobalDirty(), false, 'global clean after detach');
  s.attachGlobalBuffer(globalSav);
  eq(s.isGlobalDirty(), false, 'global clean right after re-attach');

  // 4) empty session attachGlobalBuffer works cleanly
  const sEmpty = Core.createSession(Catalog);
  sEmpty.attachGlobalBuffer(globalSav);
  eq(sEmpty.getSummary().hasGlobal, true, 'empty session attachGlobalBuffer hasGlobal');
  eq(sEmpty.getSummary().hasLocal, false, 'empty session attachGlobalBuffer hasLocal false');
  eq(sEmpty.isGlobalDirty(), false, 'empty session attachGlobalBuffer clean');
});

test('bin(8) [rawSz, count, body] & bin(4) [rawSz, body] non-empty roundtrip (Domains 1:9 & 19:76)', () => {
  const { localSav } = Codec.createDemoSaveBundle();
  const parsed = Wire.parseArchive(localSav, { strictCrc: true });

  // Populate Domain 1 dataId=9 (InstantNotifications: bin(8)) with rawSz=605, count=50
  const bin8 = new Deflate.ByteWriter();
  bin8.writeI32(605);
  bin8.writeI32(50);
  const body8 = new Uint8Array(605);
  for (let i = 0; i < 605; i++) body8[i] = (i * 13 + 7) & 0xff;
  bin8.writeBytes(body8);
  Wire.setEntryRaw(parsed, 1, 9, bin8.toUint8Array());

  // Populate Domain 19 dataId=76 (DreamBackArchiveBackup: bin(4)) with rawSz=37
  const bin4 = new Deflate.ByteWriter();
  bin4.writeI32(37);
  const body4 = new Uint8Array(37);
  for (let i = 0; i < 37; i++) body4[i] = (i * 29 + 3) & 0xff;
  bin4.writeBytes(body4);
  Wire.setEntryRaw(parsed, 19, 76, bin4.toUint8Array());

  const packed = Wire.serializeArchive(parsed);
  const reparsed = Wire.parseArchive(packed, { strictCrc: true });
  eq(reparsed.domains.length, 20, 'all 20 domains parsed after non-empty bin(8) & bin(4)');
  const e19 = Wire.getEntryMap(Wire.getDomain(reparsed, 1))['9'];
  eq(e19.rawBytes.length, 613, 'bin(8) rawBytes length = 8 + 605');
  ok(Buffer.from(e19.rawBytes).equals(Buffer.from(bin8.toUint8Array())), 'bin(8) byte-identical');
  const e1976 = Wire.getEntryMap(Wire.getDomain(reparsed, 19))['76'];
  eq(e1976.rawBytes.length, 41, 'bin(4) rawBytes length = 4 + 37');
  ok(Buffer.from(e1976.rawBytes).equals(Buffer.from(bin4.toUint8Array())), 'bin(4) byte-identical');
});

test('WorldInfo int64 DateTime.Ticks (> MAX_SAFE_INTEGER) parses cleanly & syncs edits', () => {
  const { localSav } = Codec.createDemoSaveBundle();
  const parsed = Wire.parseArchive(localSav, { strictCrc: true });
  parsed.worldInfo.savingTimestamp = '639315156316720375';
  parsed.worldInfo.taiwuSurname = '남';
  parsed.worldInfo.taiwuGivenName = '천유';
  parsed.worldInfo._dirty = true;

  const packed = Wire.serializeArchive(parsed);
  const reparsed = Wire.parseArchive(packed, { strictCrc: true });
  ok(!reparsed.worldInfo._parseError, 'WorldInfo has no _parseError for DateTime.Ticks');
  eq(reparsed.worldInfo.savingTimestamp, '639315156316720375', 'savingTimestamp preserved exactly');
  eq(reparsed.worldInfo.taiwuSurname, '남', 'taiwuSurname parsed');
  eq(reparsed.worldInfo.taiwuGivenName, '천유', 'taiwuGivenName parsed');

  // Verify applyWorld updates worldInfo._dirty and persists surname/currDate
  const s = Core.createSession(Catalog).loadBuffers(null, packed);
  s.updateWorld({ taiwuSurname: '임', currDate: 42 });
  const out = s.exportLocalBuffer();
  const re2 = Wire.parseArchive(out, { strictCrc: true });
  eq(re2.worldInfo.taiwuSurname, '임', 'updated taiwuSurname persisted to WorldInfo');
  eq(re2.worldInfo.currDate, 42, 'updated currDate synced to WorldInfo');
  eq(re2.worldInfo.savingTimestamp, '639315156316720375', 'savingTimestamp kept on dirty WorldInfo write');
});

test('Character tail i32 framing preserves opaque frames (fid 39/41/62/71/74) & 8-byte empty inventory', () => {
  const { localSav } = Codec.createDemoSaveBundle();
  const parsed = Wire.parseArchive(localSav, { strictCrc: true });
  const model = Codec.decodeArchiveModel(parsed);
  const ch1 = model.characters.find((c) => c.id === 1);
  ok(ch1._tailFrames && ch1._tailFrames[74] && ch1._tailFrames[74].length === 16, 'fid=74 16-byte frame parsed');
  // Inject custom opaque bytes into fid=74 and verify lossless preservation across feature edit
  const custom74 = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  ch1._tailFrames[74] = custom74;
  ch1.inventory = [];
  ch1.featureIds.push(606);
  ch1._dirty = true;
  Codec.applyModelToParsed(parsed, parsed, model);
  const out = Wire.serializeArchive(parsed);

  const re = Wire.parseArchive(out, { strictCrc: true });
  const m2 = Codec.decodeArchiveModel(re);
  const ch1b = m2.characters.find((c) => c.id === 1);
  ok(ch1b.featureIds.includes(606), 'edited featureIds persisted');
  ok(Buffer.from(ch1b._tailFrames[74]).equals(Buffer.from(custom74)), 'fid=74 opaque bytes preserved');
  eq(ch1b._tailFrames[57].length, 4, 'empty inventory body is 4 bytes (count=0)');
  deepEq(Array.from(ch1b._tailFrames[57]), [0, 0, 0, 0], 'empty inventory frame is [i32 4][i32 0]');
});

test('World 40/41 mapping, Taiwu scalar i16 26/27/28, CombatSkill fid=0 key & Item tail/cat5..12 fid=3', () => {
  const { localSav } = Codec.createDemoSaveBundle();
  const parsed = Wire.parseArchive(localSav, { strictCrc: true });
  const model = Codec.decodeArchiveModel(parsed);

  // World 40=breakoutDifficulty, 41=readingDifficulty
  model.world.breakoutDifficulty = 3;
  model.world.readingDifficulty = 1;
  // Taiwu scalar 26/27/28
  eq(typeof model.taiwu.babyBonusMainAttributes, 'number', 'babyBonusMainAttributes is scalar');
  model.taiwu.babyBonusMainAttributes = 12;
  model.taiwu.babyBonusLifeSkillQualifications = 34;
  model.taiwu.babyBonusCombatSkillQualifications = 56;
  // CombatSkill fid=0 key preservation
  const cs0 = model.combatSkills[0];
  const origKey = Buffer.from(cs0._objBytes.subarray(0, 8));
  cs0.readingState = 7;
  cs0._dirty = true;
  // Item cat=0 (weapon) tail preservation + cat=10 (SkillBook, cat>=5) currDurability=fid 3 vs modState=fid 4
  const weapon = model.objectItems.find((it) => it.categoryId === 0);
  const book = model.objectItems.find((it) => it.categoryId === 10);
  ok(weapon && weapon._objBytes.length === 33, 'demo weapon has 29B fixed + 4B tail');
  const origBookModByte = book._objBytes[10]; // fid=4 ModificationState offset (4+2+2+2=10)
  weapon.currDurability = 88;
  weapon._dirty = true;
  book.currDurability = 7;
  book._dirty = true;

  Codec.applyModelToParsed(parsed, parsed, model);
  const re = Wire.parseArchive(Wire.serializeArchive(parsed), { strictCrc: true });
  const m2 = Codec.decodeArchiveModel(re);
  eq(m2.world.breakoutDifficulty, 3, 'DataId 40 breakoutDifficulty persisted');
  eq(m2.world.readingDifficulty, 1, 'DataId 41 readingDifficulty persisted');
  eq(m2.taiwu.babyBonusMainAttributes, 12, 'Taiwu 5:26 scalar i16 persisted');
  eq(m2.taiwu.babyBonusLifeSkillQualifications, 34, 'Taiwu 5:27 scalar i16 persisted');
  eq(m2.taiwu.babyBonusCombatSkillQualifications, 56, 'Taiwu 5:28 scalar i16 persisted');
  ok(Buffer.from(m2.combatSkills[0]._objBytes.subarray(0, 8)).equals(origKey), 'CombatSkill fid=0 key preserved');
  const weapon2 = m2.objectItems.find((it) => it.categoryId === 0);
  eq(weapon2._objBytes.length, 33, 'weapon 4-byte dynamic tail preserved');
  eq(weapon2.currDurability, 88, 'weapon currDurability updated');
  const book2 = m2.objectItems.find((it) => it.categoryId === 10);
  eq(book2.currDurability, 7, 'book (cat=10) fid=3 currDurability updated');
  eq(book2._objBytes[10], origBookModByte, 'book (cat=10) fid=4 ModificationState untouched');
});

test('COW baseline dirty/diff, hero-first listCharacters, and public-only JSON snapshot', () => {
  const { globalSav, localSav } = Codec.createDemoSaveBundle();
  const s = Core.createSession(Catalog).loadBuffers(globalSav, localSav);
  // Make char id=3 the hero to verify hero-first reordering
  s.updateTaiwu({ taiwuCharId: 3 });
  const list = s.listCharacters('', false);
  eq(list[0].id, 3, 'hero character sorted first regardless of raw array index');
  eq(list[0].isHero, true, 'first character marked isHero');

  // Exported snapshot excludes _* binary/internal properties
  const snapObj = JSON.parse(s.exportJsonSnapshot());
  ok(!('_charCollection' in snapObj), 'snapshot omits _charCollection');
  ok(!('_fixedRaw' in snapObj.characters[0]), 'snapshot omits character _fixedRaw');
  ok(!('_origObjBytes' in snapObj.characters[0]), 'snapshot omits character _origObjBytes');

  // Mutate and revert character -> COW dirty detects clean state
  const s2 = Core.createSession(Catalog).loadBuffers(globalSav, localSav);
  const origExp = s2.getCharacterDetail(1).exp;
  s2.updateCharacter(1, { exp: origExp + 50 });
  eq(s2.isLocalDirty(), true, 'localDirty true after char edit');
  ok(s2.computeDiff().some((d) => d.target === 'characters[1].exp'), 'computeDiff finds char exp diff');
  s2.updateCharacter(1, { exp: origExp });
  eq(s2.isLocalDirty(), false, 'localDirty returns false when reverted to original value');
});

test('Review fixes: _tailOverflow lossless roundtrip, _extraTail JSON import preservation, __proto__ guard & numeric string scalarI16', () => {
  const { globalSav, localSav } = Codec.createDemoSaveBundle();

  // 1) _tailOverflow: corrupt/unknown trailing bytes starting at fid=74 must NOT duplicate fid=74 frame on edit
  const p1 = Wire.parseArchive(localSav, { strictCrc: true });
  const d4 = Wire.getDomain(p1, 4);
  const col4 = Wire.readObjCollection(Wire.getEntryMap(d4)['0'].rawBytes, 4);
  const origChar0 = col4.items[0].objBytes;
  // Truncate last 20 bytes (fid=74 frame) and append synthetic bad size (-5) at fid=74 boundary
  const trunc = new Uint8Array(origChar0.length - 20 + 8);
  trunc.set(origChar0.subarray(0, origChar0.length - 20), 0);
  const dv = new DataView(trunc.buffer);
  dv.setInt32(origChar0.length - 20, -5, true);
  trunc.set([0xaa, 0xbb, 0xcc, 0xdd], origChar0.length - 16);
  col4.items[0].objBytes = trunc;
  Wire.setEntryRaw(p1, 4, 0, Wire.writeObjCollection(col4, 4, col4.items));
  const m1 = Codec.decodeArchiveModel(p1);
  const ch0 = m1.characters[0];
  ok(ch0._tailOverflow && ch0._tailOverflow.length === 8, '_tailOverflow captured exact 8 bytes from frameStart');
  ok(!ch0._tailOrder.includes(74), 'overflowed fid=74 NOT pushed to _tailOrder');
  ch0.exp = 12345;
  ch0._dirty = true;
  Codec.applyModelToParsed(p1, p1, m1);
  const col4b = Wire.readObjCollection(Wire.getEntryMap(Wire.getDomain(p1, 4))['0'].rawBytes, 4);
  eq(col4b.items[0].objBytes.length, trunc.length, 'edited char with _tailOverflow keeps exact byte length without duplicate frame');
  ok(Buffer.from(col4b.items[0].objBytes.subarray(col4.fixedSum)).equals(Buffer.from(trunc.subarray(col4.fixedSum))), 'tail bytes 100% preserved across edit');

  // 1b) _tailOverflow at the VERY FIRST frame (fid=17 -> _tailOrder=[]) must NOT emit default frames before _tailOverflow
  const pFirst = Wire.parseArchive(localSav, { strictCrc: true });
  const colFirst = Wire.readObjCollection(Wire.getEntryMap(Wire.getDomain(pFirst, 4))['0'].rawBytes, 4);
  const badFirst = new Uint8Array(colFirst.fixedSum + 10);
  badFirst.set(colFirst.items[0].objBytes.subarray(0, colFirst.fixedSum), 0);
  new DataView(badFirst.buffer).setInt32(colFirst.fixedSum, -9, true);
  badFirst.set([0xde, 0xad, 0xbe, 0xef, 0x11, 0x22], colFirst.fixedSum + 4);
  colFirst.items[0].objBytes = badFirst;
  Wire.setEntryRaw(pFirst, 4, 0, Wire.writeObjCollection(colFirst, 4, colFirst.items));
  const mFirst = Codec.decodeArchiveModel(pFirst);
  eq(mFirst.characters[0]._tailOrder.length, 0, 'first-frame failure yields empty _tailOrder');
  mFirst.characters[0].exp = 7777;
  mFirst.characters[0]._dirty = true;
  Codec.applyModelToParsed(pFirst, pFirst, mFirst);
  const colFirstB = Wire.readObjCollection(Wire.getEntryMap(Wire.getDomain(pFirst, 4))['0'].rawBytes, 4);
  eq(colFirstB.items[0].objBytes.length, badFirst.length, 'first-frame overflow preserves exact byte length');
  ok(Buffer.from(colFirstB.items[0].objBytes.subarray(colFirst.fixedSum)).equals(Buffer.from(badFirst.subarray(colFirst.fixedSum))), 'first-frame overflow tail bytes byte-identical');

  // 1c) Opaque unparsed tail field (fid=17 with trailing extra bytes) rejects edit and keeps raw bytes intact
  const pOpaque = Wire.parseArchive(localSav, { strictCrc: true });
  const colOp = Wire.readObjCollection(Wire.getEntryMap(Wire.getDomain(pOpaque, 4))['0'].rawBytes, 4);
  const origOp = colOp.items[0].objBytes;
  const origF17Sz = new DataView(origOp.buffer, origOp.byteOffset + colOp.fixedSum, 4).getInt32(0, true);
  const extra17 = new Uint8Array(origOp.length + 3);
  extra17.set(origOp.subarray(0, colOp.fixedSum), 0);
  new DataView(extra17.buffer).setInt32(colOp.fixedSum, origF17Sz + 3, true);
  extra17.set(origOp.subarray(colOp.fixedSum + 4, colOp.fixedSum + 4 + origF17Sz), colOp.fixedSum + 4);
  extra17.set([0xfe, 0xed, 0xfa], colOp.fixedSum + 4 + origF17Sz);
  extra17.set(origOp.subarray(colOp.fixedSum + 4 + origF17Sz), colOp.fixedSum + 4 + origF17Sz + 3);
  colOp.items[0].objBytes = extra17;
  Wire.setEntryRaw(pOpaque, 4, 0, Wire.writeObjCollection(colOp, 4, colOp.items));
  const sOp = Core.createSession(Catalog).loadBuffers(globalSav, Wire.serializeArchive(pOpaque));
  const opCh = sOp.model.characters[0];
  eq(opCh.featureIds, undefined, 'unparseable fid=17 leaves featureIds undefined');
  assert.throws(() => sOp.addCharacterFeature(opCh.id, 606), 'addCharacterFeature rejects opaque fid=17');
  sOp.updateCharacter(opCh.id, { exp: 4444 });
  const opOut = sOp.exportLocalBuffer();
  const opRe = Codec.decodeArchiveModel(Wire.parseArchive(opOut, { strictCrc: true }));
  ok(Buffer.from(opRe.characters[0]._tailFrames[17]).equals(Buffer.from(opCh._tailFrames[17])), 'opaque fid=17 bytes preserved on unrelated edit');

  // 2) _extraTail preservation across exportJsonSnapshot -> importJsonSnapshot -> exportLocalBuffer
  const sExtra = Core.createSession(Catalog).loadBuffers(globalSav, localSav);
  const extraBytes = Uint8Array.from([0x11, 0x22, 0x33]);
  sExtra.model.taiwuLifeSkills[0]._extraTail = extraBytes;
  sExtra.model.taiwuCombatSkills[0]._extraTail = Uint8Array.from([0x44, 0x55]);
  // Also add a brand-new combatSkill (1, 77) and verify snapshot import restores it into fresh original session
  sExtra.updateCombatSkill(1, 77, { readingState: 15, breakoutStepsCount: 9 });
  const snap = sExtra.exportJsonSnapshot();
  sExtra.importJsonSnapshot(snap);
  ok(Buffer.from(sExtra.model.taiwuLifeSkills[0]._extraTail).equals(Buffer.from(extraBytes)), 'lifeSkill _extraTail preserved after importJsonSnapshot');
  ok(Buffer.from(sExtra.model.taiwuCombatSkills[0]._extraTail).equals(Buffer.from([0x44, 0x55])), 'combatSkill _extraTail preserved after importJsonSnapshot');
  const outExtra = sExtra.exportLocalBuffer();
  const mExtra = Codec.decodeArchiveModel(Wire.parseArchive(outExtra, { strictCrc: true }));
  ok(Buffer.from(mExtra.taiwuLifeSkills[0]._extraTail).equals(Buffer.from(extraBytes)), 'lifeSkill _extraTail survived binary roundtrip');
  ok(Buffer.from(mExtra.taiwuCombatSkills[0]._extraTail).equals(Buffer.from([0x44, 0x55])), 'combatSkill _extraTail survived binary roundtrip');

  // Import snapshot with newly added combatSkill into untouched original session & verify .sav reload
  const sFresh = Core.createSession(Catalog).loadBuffers(globalSav, localSav);
  sFresh.importJsonSnapshot(snap);
  const outFresh = sFresh.exportLocalBuffer();
  const mFresh = Codec.decodeArchiveModel(Wire.parseArchive(outFresh, { strictCrc: true }));
  const restoredSkill = mFresh.combatSkills.find((x) => x.charId === 1 && x.skillId === 77);
  ok(restoredSkill, 'newly added combatSkill restored via importJsonSnapshot and persisted to .sav');
  eq(restoredSkill.readingState, 15, 'restored combatSkill readingState persisted');
  eq(restoredSkill.breakoutStepsCount, 9, 'restored combatSkill breakoutStepsCount persisted');

  // 3) __proto__ prototype pollution guard + numeric string & overflow clamp scalarI16
  const sProto = Core.createSession(Catalog).loadBuffers(globalSav, localSav);
  sProto.importJsonSnapshot(JSON.stringify({
    taiwu: {
      babyBonusMainAttributes: '42',
      babyBonusLifeSkillQualifications: 2147483648,
      babyBonusCombatSkillQualifications: -2147483649
    },
    characters: [{ id: '__proto__', exp: 999999 }]
  }));
  eq(({})._dirty, undefined, 'Object.prototype._dirty not polluted by __proto__ snapshot id');
  eq(({}).exp, undefined, 'Object.prototype.exp not polluted by __proto__ snapshot id');
  const outProto = sProto.exportLocalBuffer();
  const mProto = Codec.decodeArchiveModel(Wire.parseArchive(outProto, { strictCrc: true }));
  eq(mProto.taiwu.babyBonusMainAttributes, 42, 'numeric string scalarI16 persisted as 42');
  eq(mProto.taiwu.babyBonusLifeSkillQualifications, 32767, 'scalarI16(2147483648) clamped to +32767 without sign wrap');
  eq(mProto.taiwu.babyBonusCombatSkillQualifications, -32768, 'scalarI16(-2147483649) clamped to -32768');
});

console.log('\n────────────────────────────────────────');
console.log('passed: ' + passed + ', failed: ' + failures.length);
if (failures.length) {
  for (const f of failures) console.error(f.name, f.err);
  process.exit(1);
}
process.exit(0);
