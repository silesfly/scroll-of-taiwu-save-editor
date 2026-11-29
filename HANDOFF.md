# HANDOFF — 태오회권 세이브 에디터

- **프로젝트 루트**: `/home/jiyoung/workspace/editors/태오회권_에디터`
- **최종 갱신**: `2026-11-29` (`HYUP-W20261129-002`)
- **기준 브랜치**: `main`

## 완료된 구현 요약
1. **REA / ECMA-335 메타데이터 기반 `ArchiveData` v4 코덱 (`src/taiwu-deflate.js`, `src/taiwu-wire.js`, `src/taiwu-codec.js`) — `HYUP-W20261129-002` 실세이브 전수 호환 수정**
   - `T1G` / `T1L` 헤더(`HeaderCRC32` +4, `ContentCRC32` +12) 및 순수 JS / Node `zlib` RFC1951 deflate/inflate 상호운용.
   - **`bin(8)`/`bin(4)` 헤더 순서 정정 (`src/taiwu-wire.js`)**: `GameData.Shared.dll` 대조로 7개 `bin(8)` 필드(`1:9`, `5:92`, `9:27`, `18:1`, `19:12`, `19:57`, `19:118`)가 모두 `ReadonlyRecordCollection : RawDataBlock` (`[i32 rawDataSize][i32 count][byte[rawDataSize]]`)임을 확인해 진행 세이브 `바이트 리더 범위를 초과했습니다` 크래시 근본 해결.
   - **`WorldInfo` 64비트 타임스탬프 및 `_dirty` 동기화 (`src/taiwu-deflate.js`, `src/taiwu-wire.js`, `src/taiwu-codec.js`)**: `ByteReader.prototype.readI64Str()` 추가로 .NET `DateTime.Ticks`(~`6.39e17`) 안전정수 초과 파싱 실패 해소 및 `applyWorldInfo` `_dirty`/`currDate` 동기화(`_parseError` 시 원본 보호).
   - **캐릭터 동적 tail `[i32 len][body]` 프레임 정합화 및 불투명 필드 보호 (`src/taiwu-codec.js`, `src/editor-core.js`)**: 실세이브 6,195명 전수 검증 기반 모든 동적 tail(`17,29,39,40,41,57,59,62,71,74`) `[i32 len][body]` 프레이밍, 빈 인벤토리 8바이트(`[i32 4][i32 0]`) 통일, 첫 프레임 포함 `_tailOverflow` 무손실 보존 및 미해석 불투명 프레임 편집 차단 가드(`assertEditableCharTailField`).
   - **도메인 필드 매핑·꼬리 보존 보강**: `WorldDomain` `40(BreakoutDifficulty)`/`41(ReadingDifficulty)` 정정, `TaiwuDomain` `5:26/27/28` 스칼라 `i16` (`scalarI16` 선클램프) 및 `taiwuLifeSkills` `_extraTail` 보존, `CombatSkill` 원본 복사 + `fid=0` 키 합성, `ItemDomain` `CurrDurability`(`0->5`, `1..4->4`, `5..12->3`) 및 무기(`6:0`)·귀뚜라미(`6:11`) 동적 tail 무손실 보존.
2. **한국어 카탈로그 15종 (`tools/extract_catalog.py` -> `src/catalog-data.js`)**
   - `무협위키/.local/graph/scroll-of-taiwu-data/` 정본 + `GameData.Shared.dll` `Config.CharacterFeature` 리플렉션 덤프(`character_features_dump.json`) 기반 **955종 전체 특성(`#0`~`#954`)** 및 분류·등급·효과 요약(`featureMeta`: 기본 긍정 84·기본 부정 87·문파/퀘스트/특수 668·숨김/NPC 52·신계 DLC 64) 수록 (`hanzi=0`, `markup_tags=0`).
3. **세션 코어 & 단일 HTML UI (`src/editor-core.js`, `src/editor-ui.js`, `src/editor-page.html`, `build.py`)**
   - **실세이브 대용량 O(N²) OOM 및 DOM 병목 해소 (`HYUP-W20261129-002`)**: `ch._col`/`objectItem._collection` 중복 참조 제거, `_` 내부 키 제외 `stringifyPublic`/`clonePublic`, 소규모 섹션 + 대용량 컬렉션 Copy-on-Write(`_origChars`/`_origSkills`/`_origItems`) 기반 O(변경건수) `isLocalDirty`/`computeDiff`, `importJsonSnapshot` `Object.create(null)` 프로토타입 오염 차단·`_extraTail` 보존·신규 `combatSkills` 복원, 주인공(`isHero`) 최상단 정렬·자동 선택 및 인물 목록 200명 캡 렌더링.
   - **계정 공용 기록(`global.sav`) 전용 7번째 탭 분리 (`HYUP-W20261129-001`)** 및 단일 `local.sav`/폴더 열기·원본 파일명 독립 저장·통합 스킨 `m1` (`수묵 장경각`) 유지.
   - 빌드 산출물: `dist/ScrollOfTaiwuSaveEditor-v1.0.html` (**623,816 bytes / 0.595 MiB**, SHA-256 `d23c32f77d73b20af127c98342a84ee14696771a1d1f385549c1937a2ff88179`).
4. **Python CLI & HTTP 루프백 서버 (`taiwu_editor.py`)**
   - `demo`, `validate`, `inspect`, `presets`, `edit`, `serve` 및 경로 탈출 차단(`403`), `Origin` 검사(`403`), 백업 생성 검증.
5. **Windows `.NET 4.8` WebView2 호스트 (`src/SaveStore.cs`, `src/SaveEditor.cs`, `tests/SaveStoreTests.cs`)**
   - 커널 핸들 기반 원자 교체 및 롤백 보호 유지.

## 검증 영수증 (최종 수정 이후 실행)
- `node --check src/taiwu-deflate.js src/taiwu-wire.js src/taiwu-codec.js src/editor-core.js src/editor-ui.js`: **PASS**
- `python3 tools/extract_catalog.py --check-only`: **PASS** (`Check passed successfully. Verified 15 categories.`, 955종 특성, `hanzi=0`, `tags=0`)
- `python3 build.py`: **PASS** (`623,816 바이트`, SHA-256 `d23c32f77d73b20af127c98342a84ee14696771a1d1f385549c1937a2ff88179`)
- `node tests/test_editor.cjs`: **PASS** (`passed: 27, failed: 0` — 비어 있지 않은 `bin(8)`/`bin(4)`, `DateTime.Ticks` `WorldInfo`, `Character` tail `[i32 len][body]` 및 첫 프레임/끝 프레임 `_tailOverflow` 무손실·불투명 필드 편집 거부, `World 40/41`·`Taiwu 26/27/28` `scalarI16` 선클램프·`CombatSkill fid=0`·`Item cat=0` tail 및 `cat=5..12 fid=3`, COW `isLocalDirty`/`computeDiff`·`__proto__` 차단·`_extraTail`·신규 무공 스냅샷 복원 포함)
- `python3 -W error -B -m unittest discover -s tests -v`: **PASS** (`Ran 10 tests — OK`)
- **실유저 진행·모드 세이브 검증 (`SaveGames.7z` — `local.sav`·백업 8종 @ 33,073,388B + `global.sav`, 인물 6,195명·무공 54,627건·오브젝트 물품 40,593건)**: 8종 전량 로드·주인공 `남천유(#6684)` 1번 정렬, 비편집/캐릭터 편집·원복/`WorldInfo` 편집·원복/무공·무기·비급 편집·원복 모두 `33,073,388B` 본문 및 `1,096B` `WorldInfo` **100% 바이트 단위 일치 PASS**.
- Playwright 헤드리스 Chrome E2E (`ScrollOfTaiwuSaveEditor-v1.0.html`에 실제 5.9MB `local.sav` + `global.sav` 업로드·200명 캡·7탭 전환·`#606` 추가·다운로드 저장 → Python `taiwu_editor.py validate` 및 Node 교차 검증 `CRC32=OK, #606=OK, workingDb=EXACT, worldInfo=EXACT`): **PASS** (`pageErrors=0`)
- Duplication Guard (`duplicate_guard.py scan --target src --target tests`): **PASS** (`new_target_groups=0`, `issues=0`)
- `#5 review_gate`: Pass 1 `AGY Opus` (`claude-opus-5-5-high`, `9cb4f256-c340-4497-8c0e-eae4357f8f63`) P1 2건·P2 3건 수정 → Pass 2 `gpt-6.2-astra xhigh` (`01a22577-7de7-7643-851a-ddbbe0d38382`) 파생 P1 3건·P2 1건 수정 → Pass 3 `GCP Carbon High` (`gemini-4-carbon-high`, `8aULa-3gKu6ri-IP8cHe-Ac`) 공개 교차-계열 델타 검증 **`VERDICT: APPROVE`** (P0/P1 0건)

## NOT_RUN / 잔여 확인 사항
- Steam 실게임 클라이언트(`The Scroll Of Taiwu`, AppID `838350`)에서 실제 편집된 `.sav` 파일 로드 후 게임 재실행 통합 테스트: **NOT_RUN**.
- 단독 Windows `.exe` GitHub Release(`ScrollOfTaiwuSaveEditor.exe`) 재업로드: **NOT_RUN** (통합 `HyupEditors.exe` 및 `hyupwiki.com/scroll-of-taiwu/editor/app/` 우선 동기화).
