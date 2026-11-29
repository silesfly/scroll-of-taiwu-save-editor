/* editor-core.js — 태오회권 에디터 핵심 로직 (UMD) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      (function () { try { return require('./taiwu-codec.js'); } catch (e) { return null; } })(),
      (function () { try { return require('./taiwu-wire.js'); } catch (e) { return null; } })(),
      (function () { try { return require('./catalog-data.js'); } catch (e) { return null; } })()
    );
  } else {
    root.TaiwuEditorCore = factory(root.TaiwuCodec, root.TaiwuWire, root.TAIWU_CATALOG);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (Codec, Wire, DefaultCatalog) {
  'use strict';

  /* ---------- 한국어 유틸 ---------- */
  var GENDER = { 1: '남', 0: '여', '-1': '미상' };
  var MAIN_STAT_NAMES = ['완력', '민첩', '정신력', '체질', '근골', '지력'];
  var LIFE_SKILL_NAMES = [
    '음률', '기성', '서예', '회화', '산술', '감정', '단조', '목공',
    '의술', '독술', '직금', '명장', '도교', '불교', '요리', '잡학'
  ];
  var COMBAT_SKILL_NAMES = [
    '내공', '신법', '비기', '권법', '지법', '각법', '암기',
    '검법', '도법', '창술', '기문', '편술', '궁술', '악기'
  ];
  var RESOURCE_NAMES = ['식재', '목재', '금철', '옥석', '직물', '약재', '은전', '명성'];
  var BODY_NAMES = [
    '가슴(외상)', '요복(외상)', '두부(외상)', '왼팔(외상)', '오른팔(외상)', '왼다리(외상)', '오른다리(외상)',
    '가슴(내상)', '요복(내상)', '두부(내상)', '왼팔(내상)', '오른팔(내상)', '왼다리(내상)', '오른다리(내상)',
    '부상15', '부상16'
  ];
  var POISON_NAMES = ['열독', '울독', '한독', '적독', '부독', '환독'];
  var NEILI_ALLOC_NAMES = ['금강', '자하', '현음', '순양'];

  function safeDisplayName(name, fallback) {
    if (!name || typeof name !== 'string') return fallback || '이름없음';
    var t = name.trim();
    if (!t) return fallback || '이름없음';
    return t;
  }

  function formatTaiwuDate(currDate) {
    if (typeof currDate !== 'number' || currDate < 0) return '알수없음';
    var year = Math.floor(currDate / 360) + 1;
    var day = currDate % 360;
    var month = Math.floor(day / 30) + 1;
    var dday = (day % 30) + 1;
    return year + '년 ' + month + '월 ' + dday + '일';
  }

  function publicReplacer(k, v) {
    if (k && k.charCodeAt(0) === 95) return undefined;
    return v;
  }
  function stringifyPublic(x, space) {
    return JSON.stringify(x, publicReplacer, space);
  }
  function clonePublic(x) {
    if (x === null || x === undefined) return x;
    return JSON.parse(stringifyPublic(x));
  }
  function cloneJSON(x) { return clonePublic(x); }
  function stringifyCanonical(x) {
    return JSON.stringify(stripInternalKeys(x));
  }

  var U64_MAX_TEXT = '18446744073709551615';

  function normalizeU64Text(value) {
    var text;
    if (typeof value === 'number') {
      if (!isFinite(value) || Math.floor(value) !== value || value < 0 || value > 9007199254740991) {
        throw new Error('전역 플래그는 0 이상의 64비트 정수여야 합니다.');
      }
      text = String(value);
    } else if (typeof value === 'string') {
      text = value.trim();
    } else {
      throw new Error('전역 플래그는 0 이상의 64비트 정수여야 합니다.');
    }
    if (!/^[0-9]+$/.test(text)) {
      throw new Error('전역 플래그는 숫자로만 입력해 주세요.');
    }
    while (text.length > 1 && text.charAt(0) === '0') text = text.slice(1);
    if (text.length > U64_MAX_TEXT.length || (text.length === U64_MAX_TEXT.length && text > U64_MAX_TEXT)) {
      throw new Error('전역 플래그가 64비트 최대값을 초과했습니다.');
    }
    return text;
  }

  function normalizeChickenId(id) {
    var n = typeof id === 'string' && id.trim() !== '' ? Number(id.trim()) : id;
    if (typeof n !== 'number' || !isFinite(n) || Math.floor(n) !== n || n < -32768 || n > 32767) {
      throw new Error('신계 번호는 -32768 ~ 32767 사이의 정수여야 합니다.');
    }
    return n;
  }

  function normalizeOwnedChickens(value) {
    if (!Array.isArray(value)) {
      throw new Error('보유 신계 목록은 배열 형식이어야 합니다.');
    }
    var out = [];
    var seen = {};
    for (var i = 0; i < value.length; i++) {
      var id = normalizeChickenId(value[i]);
      var key = 'k' + id;
      if (!seen[key]) {
        seen[key] = true;
        out.push(id);
      }
    }
    return out;
  }

  function stripInternalKeys(value) {
    if (value === null || value === undefined || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(stripInternalKeys);
    var out = {};
    var keys = Object.keys(value).sort();
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k.charAt(0) === '_') continue;
      out[k] = stripInternalKeys(value[k]);
    }
    return out;
  }

  function detectArchiveKind(bytes) {
    if (!bytes) return null;
    var data = bytes;
    if (typeof ArrayBuffer !== 'undefined' && data instanceof ArrayBuffer) {
      data = new Uint8Array(data);
    } else if (
      typeof ArrayBuffer !== 'undefined' &&
      data.buffer instanceof ArrayBuffer &&
      typeof data.byteLength === 'number'
    ) {
      data = new Uint8Array(data.buffer, data.byteOffset || 0, data.byteLength);
    }
    if (!data || typeof data.length !== 'number' || data.length < 3) return null;
    if (data[0] === 0x54 && data[1] === 0x31) {
      if (data[2] === 0x47) return 'global';
      if (data[2] === 0x4c) return 'local';
    }
    return null;
  }

  /* ---------- 프리셋 ---------- */
  var PRESETS = {
    hero_max_stats: {
      id: 'hero_max_stats',
      label: '주인공 능력치 최대',
      description: '주인공의 모든 능력치를 극대화합니다'
    },
    heal_cleanse: {
      id: 'heal_cleanse',
      label: '상처 정화',
      description: '부상, 중독, 기혈 혼란, 상추 침식을 제거합니다'
    },
    resources_abundant: {
      id: 'resources_abundant',
      label: '자원 풍요',
      description: '자원과 유산 포인트를 대량으로 지급합니다'
    },
    skills_complete: {
      id: 'skills_complete',
      label: '모든 기술 완성',
      description: '생활 기술과 무공을 모두 완성합니다'
    }
  };

  function emptySmallBaseline() {
    return {
      global: '{}',
      world: '{}',
      taiwu: '{}',
      taiwuCombatSkills: '[]',
      taiwuLifeSkills: '[]',
      stackableItems: '[]'
    };
  }

  /* ---------- 세션 ---------- */
  function TaiwuEditorSession(arg) {
    var isCatalogLike = !!arg && typeof arg === 'object'
      && (arg.organizations || arg.features || arg.combatSkills)
      && !(arg.localParsed || arg.localSav || arg.local || arg.globalParsed || arg.globalSav || arg.global || arg.model);

    this._baseSmall = emptySmallBaseline();
    this._origChars = {};
    this._origSkills = {};
    this._origItems = {};
    this._snapshotDirty = false;

    if (!arg || isCatalogLike) {
      this.bundle = null;
      this.catalog = isCatalogLike ? arg : (DefaultCatalog || {});
      this.globalParsed = null;
      this.localParsed = null;
      this.model = null;
      this.baselineJson = '{}';
      this.modifiedLog = [];
      return;
    }

    if (typeof arg !== 'object') {
      throw new Error('저장 데이터가 없습니다');
    }

    this.bundle = arg;
    this.catalog = arg.catalog || DefaultCatalog || {};

    if ((arg.localSav || arg.globalSav) && !(arg.localParsed || arg.local)) {
      this.globalParsed = null;
      this.localParsed = null;
      this.model = null;
      this.baselineJson = '{}';
      this.modifiedLog = [];
      this.loadBuffers(arg.globalSav, arg.localSav);
      return;
    }

    this.globalParsed = arg.globalParsed || arg.global || null;
    this.localParsed = arg.localParsed || arg.local || null;
    this.model = Codec && Codec.decodeArchiveModel
      ? Codec.decodeArchiveModel(this.globalParsed, this.localParsed)
      : clonePublic(arg.model || {});
    this._ensureShape();
    this._snapshotAllBaselines();
    this.modifiedLog = [];
  }

  TaiwuEditorSession.prototype._syncBaselineJson = function () {
    this.baselineJson = JSON.stringify({
      global: JSON.parse(this._baseSmall.global || '{}'),
      world: JSON.parse(this._baseSmall.world || '{}'),
      taiwu: JSON.parse(this._baseSmall.taiwu || '{}')
    });
  };

  TaiwuEditorSession.prototype._snapshotGlobalBaseline = function () {
    var g = (this.model && this.model.global) || {};
    this._baseSmall.global = stringifyCanonical(g);
    this._syncBaselineJson();
  };

  TaiwuEditorSession.prototype._snapshotLocalBaseline = function () {
    var m = this.model || {};
    this._baseSmall.world = stringifyCanonical(m.world || {});
    this._baseSmall.taiwu = stringifyCanonical(m.taiwu || {});
    this._baseSmall.taiwuCombatSkills = stringifyCanonical(m.taiwuCombatSkills || []);
    this._baseSmall.taiwuLifeSkills = stringifyCanonical(m.taiwuLifeSkills || []);
    this._baseSmall.stackableItems = stringifyCanonical(m.stackableItems || []);
    this._origChars = {};
    this._origSkills = {};
    this._origItems = {};
    this._snapshotDirty = false;
    this._syncBaselineJson();
  };

  TaiwuEditorSession.prototype._snapshotAllBaselines = function () {
    this._snapshotGlobalBaseline();
    this._snapshotLocalBaseline();
  };

  TaiwuEditorSession.prototype._touchChar = function (ch) {
    if (!ch) return;
    var k = String(ch.id);
    if (!Object.prototype.hasOwnProperty.call(this._origChars, k)) {
      this._origChars[k] = stringifyCanonical(ch);
    }
  };

  TaiwuEditorSession.prototype._touchSkill = function (charId, skillId, existing) {
    var k = String(Number(charId)) + ':' + String(Number(skillId));
    if (!Object.prototype.hasOwnProperty.call(this._origSkills, k)) {
      this._origSkills[k] = existing ? stringifyCanonical(existing) : null;
    }
  };

  TaiwuEditorSession.prototype._touchItem = function (index, item) {
    if (!item) return;
    var k = String(index);
    if (!Object.prototype.hasOwnProperty.call(this._origItems, k)) {
      this._origItems[k] = stringifyCanonical(item);
    }
  };

  TaiwuEditorSession.prototype.loadDemo = function () {
    var demo = Codec.createDemoSaveBundle();
    this.loadBuffers(demo.globalSav, demo.localSav);
    return this;
  };

  TaiwuEditorSession.prototype.loadBuffers = function (globalBytes, localBytes) {
    if (!globalBytes && !localBytes) {
      throw new Error('세이브 파일이 필요합니다.');
    }
    var globalKind = detectArchiveKind(globalBytes);
    var localKind = detectArchiveKind(localBytes);

    if (globalBytes && !localBytes) {
      if (globalKind !== 'global') {
        localBytes = globalBytes;
        localKind = globalKind;
        globalBytes = null;
        globalKind = null;
      }
    } else if (!globalBytes && localBytes) {
      if (localKind === 'global') {
        globalBytes = localBytes;
        globalKind = 'global';
        localBytes = null;
        localKind = null;
      }
    } else if (globalBytes && localBytes && globalKind === 'local' && localKind === 'global') {
      var swapped = globalBytes;
      globalBytes = localBytes;
      localBytes = swapped;
    }

    this.localParsed = localBytes ? Codec.parseArchive(localBytes) : null;
    this.globalParsed = globalBytes ? Codec.parseArchive(globalBytes) : null;
    if (!this.localParsed && !this.globalParsed) {
      throw new Error('세이브 파일을 읽을 수 없습니다.');
    }
    this.model = Codec.decodeArchiveModel(this.globalParsed, this.localParsed);
    this._ensureShape();
    this._snapshotAllBaselines();
    this.modifiedLog = [];
    return this;
  };

  TaiwuEditorSession.prototype.attachGlobalBuffer = function (globalBytes) {
    if (!globalBytes) {
      throw new Error('전역 저장 파일이 필요합니다.');
    }
    if (detectArchiveKind(globalBytes) === 'local') {
      return this.attachLocalBuffer(globalBytes);
    }
    var parsedG = Codec.parseArchive(globalBytes);
    if (parsedG.magic !== 'T1G') {
      throw new Error('전역 저장 파일(T1G) 형식이 아닙니다.');
    }
    this.globalParsed = parsedG;
    if (this.localParsed && this.model) {
      var decodedG = Codec.decodeArchiveModel(this.globalParsed, null);
      this.model.global = decodedG.global || {};
      this._ensureShape();
      this._snapshotGlobalBaseline();
    } else {
      this.model = Codec.decodeArchiveModel(this.globalParsed, null);
      this._ensureShape();
      this._snapshotAllBaselines();
      this.modifiedLog = [];
    }
    return this;
  };

  TaiwuEditorSession.prototype.attachLocalBuffer = function (localBytes) {
    if (!localBytes) {
      throw new Error('지역 저장 파일이 필요합니다.');
    }
    if (detectArchiveKind(localBytes) === 'global') {
      return this.attachGlobalBuffer(localBytes);
    }
    var parsedL = Codec.parseArchive(localBytes);
    if (parsedL.magic !== 'T1L') {
      throw new Error('슬롯 저장 파일(T1L) 형식이 아닙니다.');
    }
    var prevGlobalModel = (this.globalParsed && this.model && this.model.global)
      ? clonePublic(this.model.global)
      : null;
    var prevGlobalBase = this.globalParsed ? this._baseSmall.global : null;
    this.localParsed = parsedL;
    this.model = Codec.decodeArchiveModel(this.globalParsed, this.localParsed);
    if (prevGlobalModel) this.model.global = prevGlobalModel;
    this._ensureShape();
    this._snapshotLocalBaseline();
    if (prevGlobalBase !== null) {
      this._baseSmall.global = prevGlobalBase;
      this._syncBaselineJson();
    } else {
      this._snapshotGlobalBaseline();
    }
    this.modifiedLog = [];
    return this;
  };

  TaiwuEditorSession.prototype._clearLocalDirtyFlags = function () {
    if (!this.model) return;
    var groups = [this.model.characters, this.model.combatSkills, this.model.objectItems];
    groups.forEach(function (group) {
      if (Array.isArray(group)) {
        group.forEach(function (item) {
          if (item && typeof item === 'object') item._dirty = false;
        });
      }
    });
  };

  TaiwuEditorSession.prototype.detachGlobalBuffer = function () {
    this.globalParsed = null;
    if (!this.localParsed) {
      this.model = null;
      this._baseSmall = emptySmallBaseline();
      this._origChars = {};
      this._origSkills = {};
      this._origItems = {};
      this._snapshotDirty = false;
      this.baselineJson = '{}';
      this.modifiedLog = [];
      return this;
    }
    if (this.model) {
      this.model.global = { globalFlags: '0', ownedChickens: [], achievementsCount: 0, _dirty: false };
      this._ensureShape();
      this._snapshotGlobalBaseline();
    }
    return this;
  };

  TaiwuEditorSession.prototype.isGlobalDirty = function () {
    if (!this.globalParsed || !this.model) return false;
    return stringifyCanonical(this.model.global || {}) !== this._baseSmall.global;
  };

  TaiwuEditorSession.prototype.isLocalDirty = function () {
    if (!this.localParsed || !this.model) return false;
    if (this._snapshotDirty) return true;
    var m = this.model;
    var b = this._baseSmall;
    if (stringifyCanonical(m.world || {}) !== b.world) return true;
    if (stringifyCanonical(m.taiwu || {}) !== b.taiwu) return true;
    if (stringifyCanonical(m.taiwuCombatSkills || []) !== b.taiwuCombatSkills) return true;
    if (stringifyCanonical(m.taiwuLifeSkills || []) !== b.taiwuLifeSkills) return true;
    if (stringifyCanonical(m.stackableItems || []) !== b.stackableItems) return true;
    var k;
    for (k in this._origChars) {
      if (!Object.prototype.hasOwnProperty.call(this._origChars, k)) continue;
      var ch = this._findChar(k);
      if (!ch || stringifyCanonical(ch) !== this._origChars[k]) return true;
    }
    for (k in this._origSkills) {
      if (!Object.prototype.hasOwnProperty.call(this._origSkills, k)) continue;
      var parts = k.split(':');
      var cid = Number(parts[0]), sid = Number(parts[1]);
      var sk = m.combatSkills.find(function (s) { return Number(s.charId) === cid && Number(s.skillId) === sid; });
      if (this._origSkills[k] === null) {
        if (sk) return true;
      } else if (!sk || stringifyCanonical(sk) !== this._origSkills[k]) {
        return true;
      }
    }
    for (k in this._origItems) {
      if (!Object.prototype.hasOwnProperty.call(this._origItems, k)) continue;
      var it = m.objectItems[Number(k)];
      if (!it || stringifyCanonical(it) !== this._origItems[k]) return true;
    }
    var ci, si, oi;
    for (ci = 0; ci < m.characters.length; ci++) {
      var curCh = m.characters[ci];
      if (curCh && curCh._dirty === true && !Object.prototype.hasOwnProperty.call(this._origChars, String(curCh.id))) return true;
    }
    for (si = 0; si < m.combatSkills.length; si++) {
      var curSk = m.combatSkills[si];
      if (curSk && curSk._dirty === true && !Object.prototype.hasOwnProperty.call(this._origSkills, String(curSk.charId) + ':' + String(curSk.skillId))) return true;
    }
    for (oi = 0; oi < m.objectItems.length; oi++) {
      var curIt = m.objectItems[oi];
      if (curIt && curIt._dirty === true && !Object.prototype.hasOwnProperty.call(this._origItems, String(oi))) return true;
    }
    return false;
  };

  TaiwuEditorSession.prototype.exportLocalBuffer = function () {
    if (!this.model || !this.localParsed) {
      throw new Error('불러온 슬롯 세이브(local.sav)가 없습니다.');
    }
    Codec.applyModelToParsed(
      this.localParsed,
      this.localParsed,
      Object.assign({}, this.model, { global: null })
    );
    var localSav = Codec.serializeArchive(this.localParsed);
    this._clearLocalDirtyFlags();
    this._snapshotLocalBaseline();
    return localSav;
  };

  TaiwuEditorSession.prototype.exportGlobalBuffer = function () {
    if (!this.model || !this.globalParsed) {
      throw new Error('불러온 계정 공용 기록(global.sav)이 없습니다.');
    }
    Codec.applyModelToParsed(this.globalParsed, null, { global: this.model.global });
    var globalSav = Codec.serializeArchive(this.globalParsed);
    if (this.model.global && typeof this.model.global === 'object') {
      this.model.global._dirty = false;
    }
    this._snapshotGlobalBaseline();
    return globalSav;
  };

  TaiwuEditorSession.prototype.exportBuffers = function () {
    if (!this.model || (!this.localParsed && !this.globalParsed)) {
      throw new Error('불러온 저장 데이터가 없습니다.');
    }
    if (this.globalParsed && this.localParsed) {
      Codec.applyModelToParsed(this.globalParsed, this.localParsed, this.model);
    } else if (this.globalParsed) {
      Codec.applyModelToParsed(this.globalParsed, null, { global: this.model.global });
    } else {
      Codec.applyModelToParsed(
        this.localParsed,
        this.localParsed,
        Object.assign({}, this.model, { global: null })
      );
    }
    var globalSav = this.globalParsed ? Codec.serializeArchive(this.globalParsed) : null;
    var localSav = this.localParsed ? Codec.serializeArchive(this.localParsed) : null;
    this._clearLocalDirtyFlags();
    if (this.model.global && typeof this.model.global === 'object') {
      this.model.global._dirty = false;
    }
    this._snapshotAllBaselines();
    return { globalSav: globalSav, localSav: localSav };
  };

  TaiwuEditorSession.prototype.exportJsonSnapshot = function () {
    return stringifyPublic(this.model || {}, 2);
  };

  function mergePublicFields(dst, src, skipKeys) {
    if (!dst || !src || typeof src !== 'object') return;
    var keys = Object.keys(src);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k.charCodeAt(0) === 95) continue;
      if (skipKeys && skipKeys[k]) continue;
      dst[k] = clonePublic(src[k]);
    }
  }

  function mergeSkillArrayById(existingArr, incomingArr) {
    var byId = Object.create(null);
    var i, rec, prev, merged;
    if (Array.isArray(existingArr)) {
      for (i = 0; i < existingArr.length; i++) {
        rec = existingArr[i];
        if (rec && rec.skillId != null) byId[String(rec.skillId)] = rec;
      }
    }
    var out = [];
    for (i = 0; i < incomingArr.length; i++) {
      rec = incomingArr[i];
      if (!rec || typeof rec !== 'object') continue;
      prev = rec.skillId != null ? byId[String(rec.skillId)] : null;
      if (prev) {
        merged = {};
        Object.keys(prev).forEach(function (k) {
          if (k.charCodeAt(0) === 95) merged[k] = prev[k];
        });
        mergePublicFields(merged, prev);
        mergePublicFields(merged, rec);
        out.push(merged);
      } else {
        out.push(clonePublic(rec));
      }
    }
    return out;
  }

  TaiwuEditorSession.prototype.importJsonSnapshot = function (text) {
    var parsed = typeof text === 'string' ? JSON.parse(text) : text;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('JSON 형식이 올바르지 않습니다.');
    }
    if (this.model && typeof this.model === 'object') {
      if (parsed.global && typeof parsed.global === 'object') mergePublicFields(this.model.global, parsed.global);
      if (parsed.world && typeof parsed.world === 'object') mergePublicFields(this.model.world, parsed.world);
      if (parsed.taiwu && typeof parsed.taiwu === 'object') {
        mergePublicFields(this.model.taiwu, parsed.taiwu, { taiwuCombatSkills: 1, taiwuLifeSkills: 1 });
      }
      var inCombatSkills = Array.isArray(parsed.taiwuCombatSkills)
        ? parsed.taiwuCombatSkills
        : (parsed.taiwu && Array.isArray(parsed.taiwu.taiwuCombatSkills) ? parsed.taiwu.taiwuCombatSkills : null);
      if (inCombatSkills) {
        this.model.taiwuCombatSkills = mergeSkillArrayById(this.model.taiwuCombatSkills, inCombatSkills);
        if (this.model.taiwu) this.model.taiwu.taiwuCombatSkills = this.model.taiwuCombatSkills;
      }
      var inLifeSkills = Array.isArray(parsed.taiwuLifeSkills)
        ? parsed.taiwuLifeSkills
        : (parsed.taiwu && Array.isArray(parsed.taiwu.taiwuLifeSkills) ? parsed.taiwu.taiwuLifeSkills : null);
      if (inLifeSkills) {
        this.model.taiwuLifeSkills = mergeSkillArrayById(this.model.taiwuLifeSkills, inLifeSkills);
        if (this.model.taiwu) this.model.taiwu.taiwuLifeSkills = this.model.taiwuLifeSkills;
      }
      if (Array.isArray(parsed.stackableItems)) this.model.stackableItems = clonePublic(parsed.stackableItems);
      if (Array.isArray(parsed.characters) && Array.isArray(this.model.characters)) {
        var charById = Object.create(null);
        for (var ci = 0; ci < this.model.characters.length; ci++) {
          charById[String(this.model.characters[ci].id)] = this.model.characters[ci];
        }
        for (var cj = 0; cj < parsed.characters.length; cj++) {
          var srcCh = parsed.characters[cj];
          if (!srcCh || srcCh.id == null) continue;
          var dstCh = charById[String(srcCh.id)];
          if (dstCh) {
            if (stringifyCanonical(dstCh) !== stringifyCanonical(srcCh)) {
              var chSkip = {};
              if (dstCh._tailFrames) {
                if (dstCh._tailFrames[17] !== undefined && !Array.isArray(dstCh.featureIds)) chSkip.featureIds = 1;
                if (dstCh._tailFrames[29] !== undefined && !Array.isArray(dstCh.learnedLifeSkills)) chSkip.learnedLifeSkills = 1;
                if (dstCh._tailFrames[40] !== undefined && !Array.isArray(dstCh.potentialFeatureIds)) chSkip.potentialFeatureIds = 1;
                if (dstCh._tailFrames[57] !== undefined && !Array.isArray(dstCh.inventory)) chSkip.inventory = 1;
                if (dstCh._tailFrames[59] !== undefined && !Array.isArray(dstCh.learnedCombatSkills)) chSkip.learnedCombatSkills = 1;
              }
              this._touchChar(dstCh);
              mergePublicFields(dstCh, srcCh, chSkip);
              dstCh._dirty = true;
            }
          }
        }
      }
      if (Array.isArray(parsed.combatSkills) && Array.isArray(this.model.combatSkills)) {
        var skByKey = Object.create(null);
        for (var si = 0; si < this.model.combatSkills.length; si++) {
          var s0 = this.model.combatSkills[si];
          skByKey[String(s0.charId) + ':' + String(s0.skillId)] = s0;
        }
        for (var sj = 0; sj < parsed.combatSkills.length; sj++) {
          var srcSk = parsed.combatSkills[sj];
          if (!srcSk || srcSk.charId == null || srcSk.skillId == null) continue;
          var sKey = String(srcSk.charId) + ':' + String(srcSk.skillId);
          var dstSk = skByKey[sKey];
          if (!dstSk) {
            var createdSk = this.updateCombatSkill(srcSk.charId, srcSk.skillId, clonePublic(srcSk));
            skByKey[sKey] = createdSk;
          } else if (stringifyCanonical(dstSk) !== stringifyCanonical(srcSk)) {
            this._touchSkill(dstSk.charId, dstSk.skillId, dstSk);
            mergePublicFields(dstSk, srcSk);
            dstSk._dirty = true;
          }
        }
      }
      if (Array.isArray(parsed.objectItems) && Array.isArray(this.model.objectItems)) {
        var itByKey = Object.create(null);
        for (var oi = 0; oi < this.model.objectItems.length; oi++) {
          var o0 = this.model.objectItems[oi];
          itByKey[String(o0.categoryId) + ':' + String(o0.id)] = { item: o0, idx: oi };
        }
        for (var oj = 0; oj < parsed.objectItems.length; oj++) {
          var srcIt = parsed.objectItems[oj];
          if (!srcIt || srcIt.categoryId == null || srcIt.id == null) continue;
          var entry = itByKey[String(srcIt.categoryId) + ':' + String(srcIt.id)];
          if (entry && stringifyCanonical(entry.item) !== stringifyCanonical(srcIt)) {
            this._touchItem(entry.idx, entry.item);
            mergePublicFields(entry.item, srcIt);
            entry.item._dirty = true;
          }
        }
      }
      this._snapshotDirty = true;
    } else {
      this.model = clonePublic(parsed);
      this._snapshotDirty = true;
    }
    this._ensureShape();
    return this;
  };

  TaiwuEditorSession.prototype._ensureShape = function () {
    var m = this.model;
    if (!m.global) m.global = {};
    if (!m.world) m.world = {};
    if (!m.taiwu) m.taiwu = {};
    if (!Array.isArray(m.characters)) m.characters = [];
    if (!Array.isArray(m.taiwuCombatSkills)) m.taiwuCombatSkills = [];
    if (!Array.isArray(m.taiwuLifeSkills)) m.taiwuLifeSkills = [];
    if (!Array.isArray(m.combatSkills)) m.combatSkills = [];
    if (!Array.isArray(m.stackableItems)) m.stackableItems = [];
    if (!Array.isArray(m.objectItems)) m.objectItems = [];
  };

  TaiwuEditorSession.prototype._findChar = function (charId) {
    charId = Number(charId);
    return this.model.characters.find(function (c) { return Number(c.id) === charId; });
  };

  TaiwuEditorSession.prototype._heroId = function () {
    var taiwu = this.model.taiwu || {};
    if (typeof taiwu.taiwuCharId === 'number') return taiwu.taiwuCharId;
    if (this.model.characters.length) return this.model.characters[0].id;
    return null;
  };

  TaiwuEditorSession.prototype._dirtyCount = function () {
    var n = 0;
    var m = this.model;
    m.characters.forEach(function (c) { if (c._dirty) n++; });
    m.combatSkills.forEach(function (s) { if (s._dirty) n++; });
    m.objectItems.forEach(function (o) { if (o._dirty) n++; });
    return n;
  };

  TaiwuEditorSession.prototype.getSummary = function () {
    var m = this.model;
    if (!m) {
      return {
        heroName: '없음',
        dateText: '-',
        currDate: 0,
        generation: 0,
        charCount: 0,
        combatSkillCount: 0,
        itemCount: 0,
        stackableCount: 0,
        dirtyCount: 0,
        isDirty: false,
        localDirty: false,
        globalDirty: false,
        hasGlobal: !!this.globalParsed,
        hasLocal: !!this.localParsed
      };
    }
    var w = m.world || {};
    var hero = this._findChar(this._heroId());
    var hasLocal = !!this.localParsed;
    var localDirty = this.isLocalDirty();
    var globalDirty = this.isGlobalDirty();
    var heroName = hasLocal
      ? safeDisplayName((w.taiwuSurname || '') + (w.taiwuGivenName || ''), hero ? this._charDisplayName(hero) : '이름없음')
      : '계정 공용 기록';
    return {
      heroName: heroName,
      dateText: hasLocal ? formatTaiwuDate(w.currDate) : '-',
      currDate: typeof w.currDate === 'number' ? w.currDate : 0,
      generation: hasLocal ? (typeof w.taiwuGenerationsCount === 'number' ? w.taiwuGenerationsCount : 1) : 0,
      charCount: m.characters.length,
      combatSkillCount: m.combatSkills.length,
      itemCount: m.objectItems.length,
      stackableCount: m.stackableItems.length,
      dirtyCount: this._dirtyCount() + (globalDirty ? 1 : 0),
      isDirty: localDirty || globalDirty,
      localDirty: localDirty,
      globalDirty: globalDirty,
      hasGlobal: !!this.globalParsed,
      hasLocal: hasLocal
    };
  };

  TaiwuEditorSession.prototype.listCharacters = function (search, onlyVillage) {
    var q = (search && String(search).trim()) || '';
    var heroId = this._heroId();
    var villageId = this.model.taiwu && typeof this.model.taiwu.taiwuVillageSettlementId === 'number'
      ? this.model.taiwu.taiwuVillageSettlementId : null;

    var heroRows = [];
    var otherRows = [];
    for (var i = 0; i < this.model.characters.length; i++) {
      var c = this.model.characters[i];
      var displayName = this._charDisplayName(c);
      if (q && displayName.indexOf(q) < 0 && String(c.id).indexOf(q) < 0) continue;
      if (onlyVillage && villageId !== null) {
        var sid = c.orgInfo ? c.orgInfo.settlementId : null;
        if (sid !== villageId) continue;
      }
      var isHero = Number(c.id) === heroId;
      var row = {
        id: c.id,
        templateId: c.templateId,
        name: displayName,
        isHero: isHero,
        genderText: GENDER[String(c.gender)] || '미상',
        actualAge: c.actualAge,
        currAge: c.currAge,
        happiness: c.happiness,
        baseMorality: c.baseMorality,
        health: c.health,
        baseMaxHealth: c.baseMaxHealth,
        maxHealth: (c.baseMaxHealth || 0) + (c.extraNeili || 0),
        orgName: this._orgName(c),
        _dirty: !!c._dirty
      };
      if (isHero) heroRows.push(row);
      else otherRows.push(row);
    }
    return heroRows.concat(otherRows);
  };

  TaiwuEditorSession.prototype._charDisplayName = function (c) {
    var cat = this.catalog || {};
    if (cat.characters && cat.characters[c.id] && cat.characters[c.id].name) {
      return String(cat.characters[c.id].name).replace(/[<>]/g, '');
    }
    if (cat.charNames && cat.charNames[c.id]) {
      return String(cat.charNames[c.id]).replace(/[<>]/g, '');
    }
    if (c.name) return safeDisplayName(String(c.name));
    return '인물' + (c.id != null ? c.id : '?');
  };

  TaiwuEditorSession.prototype._orgName = function (c) {
    var cat = this.catalog || {};
    var oi = c.orgInfo || {};
    if (cat.orgs && oi.orgTemplateId != null && cat.orgs[oi.orgTemplateId]) {
      return String(cat.orgs[oi.orgTemplateId]).replace(/[<>]/g, '');
    }
    return '무소속';
  };

  TaiwuEditorSession.prototype.getCharacterDetail = function (charId) {
    var ch = this._findChar(charId);
    if (!ch) return null;
    var self = this;
    var detail = cloneJSON(ch);
    detail.displayName = this._charDisplayName(ch);
    detail.genderText = GENDER[String(ch.gender)] || '미상';
    detail.orgName = this._orgName(ch);
    detail.maxHealth = (ch.baseMaxHealth || 0) + (ch.extraNeili || 0);
    detail.mainStats = (ch.baseMainAttributes || []).map(function (v, i) {
      return { index: i, name: MAIN_STAT_NAMES[i] || ('능력' + i), base: v, curr: (ch.currMainAttributes || [])[i] || 0 };
    });
    detail.lifeSkills = (ch.baseLifeSkillQual || []).map(function (v, i) {
      return { index: i, name: LIFE_SKILL_NAMES[i] || ('생활' + i), base: v };
    });
    detail.combatSkillQuals = (ch.baseCombatSkillQual || []).map(function (v, i) {
      return { index: i, name: COMBAT_SKILL_NAMES[i] || ('무공' + i), base: v };
    });
    detail.resourcesList = (ch.resources || []).map(function (v, i) {
      return { index: i, name: RESOURCE_NAMES[i] || ('자원' + i), value: v };
    });
    detail.injuriesList = (ch.injuries || []).map(function (v, i) {
      return { index: i, name: BODY_NAMES[i] || ('부위' + i), value: v };
    });
    detail.poisonedList = (ch.poisoned || []).map(function (v, i) {
      return { index: i, name: POISON_NAMES[i] || ('독' + i), value: v };
    });
    detail.features = (ch.featureIds || []).map(function (id) {
      var n = (self.catalog.features && self.catalog.features[id]) || null;
      return { id: id, name: n ? String(n).replace(/[<>]/g, '') : ('기질' + id) };
    });
    detail.inventoryList = (ch.inventory || []).map(function (it) {
      var bucket = self.catalog.items && self.catalog.items[String(it.itemType)];
      var rawName = bucket ? bucket[String(it.templateId)] : null;
      var typeName = (self.catalog.itemTypeNames && self.catalog.itemTypeNames[it.itemType]) || ('분류 ' + it.itemType);
      return {
        itemType: it.itemType, modState: it.modState,
        templateId: it.templateId, id: it.id, amount: it.amount,
        typeName: String(typeName).replace(/[<>]/g, ''),
        name: rawName ? String(rawName).replace(/[<>]/g, '') : ('물품 ' + it.templateId)
      };
    });
    detail.combatSkillEntries = this.model.combatSkills.filter(function (s) {
      return Number(s.charId) === Number(charId);
    }).map(function (s) {
      var meta = self.catalog.combatSkills && self.catalog.combatSkills[s.skillId];
      var sname = meta ? (typeof meta === 'string' ? meta : meta.name) : null;
      var o = cloneJSON(s);
      o.name = sname ? String(sname).replace(/[<>]/g, '') : ('무공 ' + s.skillId);
      o.grade = (meta && typeof meta === 'object' && meta.grade != null) ? meta.grade : null;
      return o;
    });
    var entryMap = {};
    detail.combatSkillEntries.forEach(function (e) { entryMap[String(e.skillId)] = e; });
    detail.learnedCombatSkills = (ch.learnedCombatSkills || []).map(function (id) {
      var meta = self.catalog.combatSkills && self.catalog.combatSkills[id];
      var sname = meta ? (typeof meta === 'string' ? meta : meta.name) : null;
      var prog = entryMap[String(id)] || {};
      return {
        id: id,
        skillId: id,
        name: sname ? String(sname).replace(/[<>]/g, '') : ('무공 ' + id),
        grade: (meta && typeof meta === 'object' && meta.grade != null) ? meta.grade : null,
        readingState: prog.readingState != null ? prog.readingState : 0,
        activationState: prog.activationState != null ? prog.activationState : 0,
        breakoutStepsCount: prog.breakoutStepsCount != null ? prog.breakoutStepsCount : 0
      };
    });
    detail.learnedLifeSkillEntries = (ch.learnedLifeSkills || []).map(function (l) {
      var lid = (l && typeof l === 'object') ? l.skillId : l;
      var lmeta = self.catalog.lifeSkills && self.catalog.lifeSkills[lid];
      var lname = Array.isArray(lmeta) ? lmeta[0] : (lmeta && typeof lmeta === 'object' ? lmeta.name : lmeta);
      var lgrade = Array.isArray(lmeta) ? lmeta[1] : (lmeta && typeof lmeta === 'object' ? lmeta.grade : null);
      return {
        skillId: lid,
        name: lname ? String(lname).replace(/[<>]/g, '') : ('기예 ' + lid),
        grade: lgrade,
        readingState: (l && typeof l === 'object' && l.readingState != null) ? l.readingState : 0
      };
    });
    return detail;
  };

  /* ---------- 변경 표시 ---------- */
  function markChar(ch) { if (ch) ch._dirty = true; }

  function assertEditableCharTailField(ch, fid, prop, label) {
    if (ch && ch._tailFrames && ch._tailFrames[fid] !== undefined && !Array.isArray(ch[prop])) {
      throw new Error((label || prop || String(fid)) + ' 필드는 해석할 수 없는 원본 바이트 형식이므로 손상 방지를 위해 수정할 수 없습니다.');
    }
  }

  /* ---------- 월드/태오/글로벌 수정 ---------- */
  TaiwuEditorSession.prototype.updateWorld = function (patch) {
    Object.assign(this.model.world, patch || {});
    return this.model.world;
  };

  TaiwuEditorSession.prototype.updateTaiwu = function (patch) {
    Object.assign(this.model.taiwu, patch || {});
    return this.model.taiwu;
  };

  TaiwuEditorSession.prototype.updateGlobal = function (patch) {
    if (!this.model) {
      throw new Error('불러온 저장 데이터가 없습니다.');
    }
    if (!this.model.global) this.model.global = {};
    if (!patch || typeof patch !== 'object') return this.model.global;
    var hasFlags = Object.prototype.hasOwnProperty.call(patch, 'globalFlags');
    var hasChickens = Object.prototype.hasOwnProperty.call(patch, 'ownedChickens');
    var nextFlags = hasFlags ? normalizeU64Text(patch.globalFlags) : null;
    var nextChickens = hasChickens ? normalizeOwnedChickens(patch.ownedChickens) : null;
    if (hasFlags) this.model.global.globalFlags = nextFlags;
    if (hasChickens) this.model.global.ownedChickens = nextChickens;
    if (hasFlags || hasChickens) this.model.global._dirty = true;
    return this.model.global;
  };

  TaiwuEditorSession.prototype.addGlobalChicken = function (chickenId) {
    if (!this.model) {
      throw new Error('불러온 저장 데이터가 없습니다.');
    }
    if (!this.model.global) this.model.global = {};
    var id = normalizeChickenId(chickenId);
    var list = normalizeOwnedChickens(Array.isArray(this.model.global.ownedChickens) ? this.model.global.ownedChickens : []);
    if (list.indexOf(id) < 0) list.push(id);
    this.model.global.ownedChickens = list;
    this.model.global._dirty = true;
    return list;
  };

  TaiwuEditorSession.prototype.removeGlobalChicken = function (chickenId) {
    if (!this.model) {
      throw new Error('불러온 저장 데이터가 없습니다.');
    }
    if (!this.model.global) this.model.global = {};
    var id = normalizeChickenId(chickenId);
    var list = normalizeOwnedChickens(Array.isArray(this.model.global.ownedChickens) ? this.model.global.ownedChickens : []);
    this.model.global.ownedChickens = list.filter(function (v) { return v !== id; });
    this.model.global._dirty = true;
    return this.model.global.ownedChickens;
  };

  /* ---------- 캐릭터 수정 ---------- */
  TaiwuEditorSession.prototype.updateCharacter = function (charId, patch) {
    var ch = this._findChar(charId);
    if (!ch) return null;
    this._touchChar(ch);
    if (patch && typeof patch === 'object') {
      Object.keys(patch).forEach(function (k) {
        if (k === 'id' || k === '_dirty') return;
        ch[k] = patch[k];
      });
    }
    markChar(ch);
    return ch;
  };

  TaiwuEditorSession.prototype.healCharacter = function (charId) {
    var ch = this._findChar(charId);
    if (!ch) return null;
    this._touchChar(ch);
    var injLen = (Array.isArray(ch.injuries) && ch.injuries.length > 0) ? ch.injuries.length : 16;
    ch.injuries = new Array(injLen).fill(0);
    ch.poisoned = new Array(6).fill(0);
    ch.disorderOfQi = 0;
    ch.xiangshuInfection = 0;
    ch.health = ch.baseMaxHealth = Math.max(ch.baseMaxHealth || 1, 10000);
    markChar(ch);
    return ch;
  };

  TaiwuEditorSession.prototype.addCharacterFeature = function (charId, featureId) {
    var ch = this._findChar(charId);
    if (!ch) return null;
    assertEditableCharTailField(ch, 17, 'featureIds', '특성');
    this._touchChar(ch);
    if (!Array.isArray(ch.featureIds)) ch.featureIds = [];
    var fid = Number(featureId);
    if (ch.featureIds.indexOf(fid) < 0) ch.featureIds.push(fid);
    markChar(ch);
    return ch;
  };

  TaiwuEditorSession.prototype.removeCharacterFeature = function (charId, featureId) {
    var ch = this._findChar(charId);
    if (!ch) return null;
    assertEditableCharTailField(ch, 17, 'featureIds', '특성');
    this._touchChar(ch);
    var fid = Number(featureId);
    if (Array.isArray(ch.featureIds)) {
      ch.featureIds = ch.featureIds.filter(function (v) { return Number(v) !== fid; });
    }
    markChar(ch);
    return ch;
  };

  /* ---------- 인벤토리 ---------- */
  TaiwuEditorSession.prototype.addInventoryItem = function (charId, itemOrType, templateId, amount) {
    var ch = this._findChar(charId);
    if (!ch) return null;
    assertEditableCharTailField(ch, 57, 'inventory', '소지품');
    this._touchChar(ch);
    if (!Array.isArray(ch.inventory)) ch.inventory = [];
    var item = (itemOrType && typeof itemOrType === 'object')
      ? itemOrType
      : { itemType: itemOrType, templateId: templateId, amount: amount };
    var nextId = 1;
    ch.inventory.forEach(function (it) { if (it.id >= nextId) nextId = it.id + 1; });
    ch.inventory.push({
      itemType: Number(item.itemType) || 0,
      modState: Number(item.modState) || 0,
      templateId: Number(item.templateId) || 0,
      id: Number(item.id) || nextId,
      amount: Number(item.amount) || 1
    });
    markChar(ch);
    return ch.inventory;
  };

  TaiwuEditorSession.prototype.updateInventoryItemAmount = function (charId, invItemId, amount) {
    var ch = this._findChar(charId);
    if (!ch) return null;
    assertEditableCharTailField(ch, 57, 'inventory', '소지품');
    if (!Array.isArray(ch.inventory)) return null;
    var it = ch.inventory.find(function (x) { return Number(x.id) === Number(invItemId); });
    if (!it) return null;
    this._touchChar(ch);
    it.amount = Math.max(0, Number(amount) || 0);
    markChar(ch);
    return it;
  };

  TaiwuEditorSession.prototype.removeInventoryItem = function (charId, invItemId) {
    var ch = this._findChar(charId);
    if (!ch) return null;
    assertEditableCharTailField(ch, 57, 'inventory', '소지품');
    if (!Array.isArray(ch.inventory)) return null;
    this._touchChar(ch);
    ch.inventory = ch.inventory.filter(function (x) { return Number(x.id) !== Number(invItemId); });
    markChar(ch);
    return ch.inventory;
  };

  TaiwuEditorSession.prototype.updateInventoryItemByIndex = function (charId, idx, amount) {
    var ch = this._findChar(charId);
    if (!ch) return null;
    assertEditableCharTailField(ch, 57, 'inventory', '소지품');
    if (!Array.isArray(ch.inventory) || !ch.inventory[idx]) return null;
    this._touchChar(ch);
    ch.inventory[idx].amount = Math.max(0, Number(amount) || 0);
    markChar(ch);
    return ch.inventory[idx];
  };

  TaiwuEditorSession.prototype.removeInventoryItemByIndex = function (charId, idx) {
    var ch = this._findChar(charId);
    if (!ch) return null;
    assertEditableCharTailField(ch, 57, 'inventory', '소지품');
    if (!Array.isArray(ch.inventory) || idx < 0 || idx >= ch.inventory.length) return null;
    this._touchChar(ch);
    ch.inventory.splice(idx, 1);
    markChar(ch);
    return ch.inventory;
  };

  TaiwuEditorSession.prototype.updateCharacterLifeSkill = function (charId, skillId, readingState) {
    var ch = this._findChar(charId);
    if (!ch) return null;
    assertEditableCharTailField(ch, 29, 'learnedLifeSkills', '생활 기예');
    this._touchChar(ch);
    if (!Array.isArray(ch.learnedLifeSkills)) ch.learnedLifeSkills = [];
    var rec = ch.learnedLifeSkills.find(function (x) { return Number(x.skillId) === Number(skillId); });
    if (!rec) {
      rec = { skillId: Number(skillId), readingState: Number(readingState) || 0, pad: 0 };
      ch.learnedLifeSkills.push(rec);
    } else {
      rec.readingState = Number(readingState) || 0;
    }
    markChar(ch);
    return rec;
  };

  /* ---------- 무공/생활 기술 ---------- */
  TaiwuEditorSession.prototype.updateCombatSkill = function (charId, skillId, patch) {
    var rec = this.model.combatSkills.find(function (s) {
      return Number(s.charId) === Number(charId) && Number(s.skillId) === Number(skillId);
    });
    this._touchSkill(charId, skillId, rec || null);
    if (!rec) {
      rec = {
        charId: Number(charId), skillId: Number(skillId),
        readingState: 0, activationState: 0,
        forcedBreakoutStepsCount: 0, breakoutStepsCount: 0,
        innerRatio: 0, obtainedNeili: 0, revoked: 0, specialEffectId: '0', _dirty: true
      };
      this.model.combatSkills.push(rec);
    }
    if (patch && typeof patch === 'object') {
      Object.keys(patch).forEach(function (k) {
        if (k === 'charId' || k === 'skillId' || k === '_dirty') return;
        rec[k] = patch[k];
      });
    }
    rec._dirty = true;
    return rec;
  };

  TaiwuEditorSession.prototype.updateTaiwuLifeSkill = function (skillId, patch) {
    var rec = this.model.taiwuLifeSkills.find(function (s) {
      return Number(s.skillId) === Number(skillId);
    });
    if (!rec) {
      rec = { skillId: Number(skillId), readingProgress: [0, 0, 0, 0, 0] };
      this.model.taiwuLifeSkills.push(rec);
    }
    if (patch && typeof patch === 'object') {
      if (Array.isArray(patch.readingProgress)) {
        rec.readingProgress = patch.readingProgress.slice(0, 5);
        while (rec.readingProgress.length < 5) rec.readingProgress.push(0);
      }
    }
    return rec;
  };

  /* ---------- 겹침/오브젝트 ---------- */
  TaiwuEditorSession.prototype.updateStackableItem = function (index, patch) {
    var s = this.model.stackableItems[index];
    if (!s) return null;
    if (patch && typeof patch === 'object') {
      if (patch.count !== undefined) s.count = Math.max(0, Number(patch.count) || 0);
    }
    return s;
  };

  TaiwuEditorSession.prototype.updateObjectItemDurability = function (index, maxDur, currDur) {
    var o = this.model.objectItems[index];
    if (!o) return null;
    this._touchItem(index, o);
    if (maxDur !== undefined) o.maxDurability = Math.max(0, Number(maxDur) || 0);
    if (currDur !== undefined) o.currDurability = Math.max(0, Number(currDur) || 0);
    o._dirty = true;
    return o;
  };

  /* ---------- 프리셋 적용 ---------- */
  TaiwuEditorSession.prototype.applyPreset = function (presetId, targetCharId) {
    if (!PRESETS[presetId]) return { ok: false, message: '알수없는 프리셋입니다' };
    var heroId = (targetCharId != null) ? Number(targetCharId) : this._heroId();
    var ch = this._findChar(heroId);
    var touched = 0;

    if (presetId === 'hero_max_stats') {
      if (!ch) return { ok: false, message: '대상 캐릭터를 찾을수없습니다' };
      this._touchChar(ch);
      ch.baseMainAttributes = [9999, 9999, 9999, 9999, 9999, 9999];
      ch.currMainAttributes = [9999, 9999, 9999, 9999, 9999, 9999];
      ch.baseLifeSkillQual = new Array(16).fill(9999);
      ch.baseCombatSkillQual = new Array(14).fill(9999);
      ch.baseNeiliAlloc = [9999, 9999, 9999, 9999];
      ch.extraNeiliAlloc = [9999, 9999, 9999, 9999];
      ch.health = ch.baseMaxHealth = 99999;
      ch.extraNeili = ch.currNeili = 99999;
      markChar(ch); touched++;
    } else if (presetId === 'heal_cleanse') {
      if (!ch) return { ok: false, message: '대상 캐릭터를 찾을수없습니다' };
      this._touchChar(ch);
      ch.injuries = new Array(16).fill(0);
      ch.poisoned = new Array(6).fill(0);
      ch.disorderOfQi = 0;
      ch.xiangshuInfection = 0;
      ch.health = ch.baseMaxHealth = Math.max(ch.baseMaxHealth || 1, 10000);
      markChar(ch); touched++;
    } else if (presetId === 'resources_abundant') {
      if (!ch) return { ok: false, message: '대상 캐릭터를 찾을수없습니다' };
      this._touchChar(ch);
      ch.resources = [999999, 999999, 999999, 999999, 999999, 999999, 999999, 999999];
      if (!this.model.taiwu) this.model.taiwu = {};
      this.model.taiwu.legacyPoint = 999999;
      this.model.taiwu.cricketLuckPoint = 999999;
      markChar(ch); touched++;
    } else if (presetId === 'skills_complete') {
      if (!ch) return { ok: false, message: '대상 캐릭터를 찾을수없습니다' };
      assertEditableCharTailField(ch, 59, 'learnedCombatSkills', '전투 무공');
      assertEditableCharTailField(ch, 29, 'learnedLifeSkills', '생활 기예');
      this._touchChar(ch);
      ch.baseLifeSkillQual = new Array(16).fill(9999);
      ch.baseCombatSkillQual = new Array(14).fill(9999);
      if (!Array.isArray(ch.learnedCombatSkills)) ch.learnedCombatSkills = [];
      for (var i = 0; i < 14; i++) {
        if (ch.learnedCombatSkills.indexOf(i) < 0) ch.learnedCombatSkills.push(i);
        this.updateCombatSkill(ch.id, i, {
          readingState: 100, activationState: 1,
          breakoutStepsCount: 9999, innerRatio: 100, obtainedNeili: 99999, revoked: 0
        });
      }
      if (!Array.isArray(ch.learnedLifeSkills)) ch.learnedLifeSkills = [];
      for (var j = 0; j < 16; j++) {
        if (!ch.learnedLifeSkills.some(function (x) { return x.skillId === j; })) {
          ch.learnedLifeSkills.push({ skillId: j, readingState: 100, pad: 0 });
        }
        this.updateTaiwuLifeSkill(j, { readingProgress: [255, 255, 255, 255, 255] });
      }
      var self = this;
      this.model.taiwuCombatSkills.forEach(function (rec) {
        rec.readingProgress = new Array(15).fill(255);
        rec.lastClearBreakPlateTime = 0;
        rec.fullPowerCastTimes = 9999;
      });
      markChar(ch); touched++;
    }
    return { ok: true, message: '프리셋을 적용했습니다', touched: touched };
  };

  /* ---------- 변경 비교 ---------- */
  TaiwuEditorSession.prototype.computeDiff = function () {
    if (!this.model) return [];
    var m = this.model;
    var b = this._baseSmall || emptySmallBaseline();
    var self = this;
    var diffs = [];

    function walk(a, a2, path, category, label) {
      if (a === a2) return;
      var ta = Object.prototype.toString.call(a);
      var tb = Object.prototype.toString.call(a2);
      if (ta !== tb) { diffs.push({ category: category, target: path, label: label, before: a, after: a2 }); return; }
      if (a === null || a2 === null || typeof a !== 'object') {
        if (a !== a2) diffs.push({ category: category, target: path, label: label, before: a, after: a2 });
        return;
      }
      if (Array.isArray(a)) {
        var len = Math.max(a.length, a2.length);
        for (var i = 0; i < len; i++) {
          walk(a[i], a2[i], path + '[' + i + ']', category, label + ' ' + i);
        }
        return;
      }
      var keys = {};
      Object.keys(a).forEach(function (k) { keys[k] = 1; });
      Object.keys(a2).forEach(function (k) { keys[k] = 1; });
      Object.keys(keys).forEach(function (k) {
        if (k.charAt(0) === '_') return;
        walk(a[k], a2[k], path + '.' + k, category, label + '.' + k);
      });
    }

    function parseSafe(str, def) {
      try { return JSON.parse(str); } catch (e) { return def; }
    }

    walk(parseSafe(b.global, {}), clonePublic(m.global || {}), 'global', '계정 공용 기록', '계정 공용 기록');
    walk(parseSafe(b.world, {}), clonePublic(m.world || {}), 'world', '월드', '월드');
    walk(parseSafe(b.taiwu, {}), clonePublic(m.taiwu || {}), 'taiwu', '태오', '태오');

    var k;
    for (k in this._origChars) {
      if (!Object.prototype.hasOwnProperty.call(this._origChars, k)) continue;
      var cb = parseSafe(this._origChars[k], {});
      var ca = this._findChar(k);
      if (!ca) continue;
      var nm = self._charDisplayName(ca);
      walk(cb, clonePublic(ca), 'characters[' + ca.id + ']', '캐릭터', nm);
    }

    for (k in this._origSkills) {
      if (!Object.prototype.hasOwnProperty.call(this._origSkills, k)) continue;
      var parts = k.split(':');
      var cid = Number(parts[0]), sid = Number(parts[1]);
      var sb = this._origSkills[k] === null ? null : parseSafe(this._origSkills[k], {});
      var sa = m.combatSkills.find(function (s) { return Number(s.charId) === cid && Number(s.skillId) === sid; });
      walk(sb, sa ? clonePublic(sa) : null, 'combatSkills[' + k + ']', '무공', '무공 ' + k);
    }

    walk(parseSafe(b.taiwuCombatSkills, []), clonePublic(m.taiwuCombatSkills || []), 'taiwuCombatSkills', '태오 무공', '태오 무공');
    walk(parseSafe(b.taiwuLifeSkills, []), clonePublic(m.taiwuLifeSkills || []), 'taiwuLifeSkills', '태오 생활', '태오 생활');
    walk(parseSafe(b.stackableItems, []), clonePublic(m.stackableItems || []), 'stackableItems', '겹침 물품', '겹침 물품');

    for (k in this._origItems) {
      if (!Object.prototype.hasOwnProperty.call(this._origItems, k)) continue;
      var ib = parseSafe(this._origItems[k], {});
      var ia = m.objectItems[Number(k)];
      walk(ib, ia ? clonePublic(ia) : null, 'objectItems[' + k + ']', '오브젝트', '오브젝트 ' + k);
    }

    return diffs;
  };

  /* ---------- 세션 생성 ---------- */
  function createSession(bundle) {
    return new TaiwuEditorSession(bundle);
  }

  return {
    PRESETS: PRESETS,
    TaiwuEditorSession: TaiwuEditorSession,
    createSession: createSession,
    detectArchiveKind: detectArchiveKind,
    formatTaiwuDate: formatTaiwuDate,
    safeDisplayName: safeDisplayName
  };
}));
