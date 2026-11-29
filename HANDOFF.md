# HANDOFF — 태오회권 세이브 에디터

- **프로젝트 루트**: `/home/jiyoung/workspace/editors/태오회권_에디터`
- **최종 갱신**: `2026-11-29` (`HYUP-W20261129-001`)
- **기준 브랜치**: `main`

## 완료된 구현 요약
1. **REA / ECMA-335 메타데이터 기반 `ArchiveData` v4 코덱 (`src/taiwu-deflate.js`, `src/taiwu-wire.js`, `src/taiwu-codec.js`)**
   - `T1G` / `T1L` 헤더(`HeaderCRC32` +4, `ContentCRC32` +12) 및 순수 JS / Node `zlib` RFC1951 deflate/inflate 상호운용.
   - 21개 도메인 프레임 워커(`DOMAIN_WIRE_SPEC`) + `workingDbBytes` 무손실 보존.
   - `GlobalDomain(0)`, `WorldDomain(1)`, `CharacterDomain(4)`(65 고정 필드 `fixedOffsets` + 10 동적 tail + `_rawTails`/`_origTailBytes`), `TaiwuDomain(5)`, `ItemDomain(6)`, `CombatSkillDomain(7)` 지원.
2. **한국어 카탈로그 15종 (`tools/extract_catalog.py` -> `src/catalog-data.js`)**
   - `무협위키/.local/graph/scroll-of-taiwu-data/` 정본 + `GameData.Shared.dll` `Config.CharacterFeature` 리플렉션 덤프(`character_features_dump.json`) 기반 **955종 전체 특성(`#0`~`#954`)** 및 분류·등급·효과 요약(`featureMeta`: 기본 긍정 84·기본 부정 87·문파/퀘스트/특수 668·숨김/NPC 52·신계 DLC 64) 수록 (`hanzi=0`, `markup_tags=0`).
3. **세션 코어 & 단일 HTML UI (`src/editor-core.js`, `src/editor-ui.js`, `src/editor-page.html`, `build.py`)**
   - **계정 공용 기록(`global.sav`) 전용 탭 분리 (`HYUP-W20261129-001`)**:
     - 기존 6개 탭에서 `세계·전승`에 섞여 있던 전역 기록을 독립된 **7번째 탭 `계정 공용 기록` (`#tab-global`, `data-tab="global"`)**으로 분리.
     - 전용 파일 입력(`#global-file-input`)·드롭존(`#global-dropzone`)·웰컴/상단 버튼으로 `global.sav`(`T1G` v4 매직 검증, `T1L` 오선택 거부)를 별도로 불러오고 편집·단독 저장(`exportGlobalBuffer`)·닫기(`detachGlobalBuffer`) 가능.
     - `exportLocalBuffer()` / `exportGlobalBuffer()` · `isLocalDirty()` / `isGlobalDirty()` 분리로 슬롯(`local.sav`)과 계정 공용 기록(`global.sav`)의 미저장 변경 상태를 상호 침범 없이 독립 보존(`globalFromServer` 가드로 HTTP 서버 슬롯 오덮어쓰기 차단).
     - `globalFlags` u64 범위 검증·보유 신계(`ownedChickens`) 칩 추가/제거(`addGlobalChicken`/`removeGlobalChicken`)·읽기 전용 `achievementsCount` 보존·접이식 고급 JSON 편집 제공.
     - `modern-web-guidance` `tabs`/`accessibility` 패턴 반영(단일 행 스크롤 `.tabs`, `::after` 밑줄 인디케이터, `ArrowLeft`/`ArrowRight`/`Home`/`End` roving `tabindex` + `aria-labelledby`, Enter `keydown`/Space `keyup` 일원화).
   - **슬롯 단일 파일(`local.sav`) 즉시 열기**, **매직 바이트(`T1L`/`T1G`, v4) 자동 판별**, **`SaveGames` 폴더 열기**(다중 `world_*` 슬롯 전환), **원본 파일명 단독 저장**, **전체 특성 도감 955종(`#0`~`#954`)** 및 통합 스킨 `m1` (`수묵 장경각`) 유지.
   - 빌드 산출물: `dist/ScrollOfTaiwuSaveEditor-v1.0.html` (**609,511 bytes / 0.581 MiB**, SHA-256 `81d1ff7283ee16aa14a40fa986a049028ee8078cf499563286683c5776d9d386`).
4. **Python CLI & HTTP 루프백 서버 (`taiwu_editor.py`)**
   - `demo`, `validate`, `inspect`, `presets`, `edit`, `serve` 및 경로 탈출 차단(`403`), `Origin` 검사(`403`), 백업 생성 검증.
5. **Windows `.NET 4.8` WebView2 호스트 (`src/SaveStore.cs`, `src/SaveEditor.cs`, `tests/SaveStoreTests.cs`)**
   - 커널 핸들 기반 원자 교체 및 롤백 보호 유지.

## 검증 영수증 (최종 수정 이후 실행)
- `node --check src/editor-core.js && node --check src/editor-ui.js`: **PASS**
- `python3 tools/extract_catalog.py --check-only`: **PASS** (`Check passed successfully. Verified 15 categories.`, 955종 특성, `hanzi=0`, `tags=0`)
- `python3 build.py`: **PASS** (`609,511 바이트`, SHA-256 `81d1ff7283ee16aa14a40fa986a049028ee8078cf499563286683c5776d9d386`)
- `node tests/test_editor.cjs`: **PASS** (`passed: 21, failed: 0` — 독립 `exportLocalBuffer`/`exportGlobalBuffer`, `detachGlobalBuffer`, `updateGlobal` 검증, `attachGlobalBuffer` 로컬 편집 보존 및 `workingDbBytes` 바이트 일치 포함)
- `python3 -W error -B -m unittest discover -s tests -v`: **PASS** (`Ran 10 tests — OK`)
- Playwright 헤드리스 Chrome E2E (`file://` 10대 시나리오: 초기 웰컴 별도 버튼, `local.sav` 단독 7탭·`world` 탭 공용 기록 미노출, `#606` 편집 후 공용 탭 `local.sav` 거부, `global.sav` 별도 로드 시 로컬 편집 보존, `globalFlags`/`ownedChickens` 편집 후 `global.sav` 단독 저장·CRC32 검증·`localDirty` 보존, 상단 `슬롯 저장` `local.sav` 단독 저장·CRC32 검증, 키보드 `ArrowRight`/`Home` 및 `aria-labelledby`, `detach-global`, 공용 단독 로드→닫기 웰컴 복귀, 한자 0건): **PASS** (`consoleErrors=0`, `pageErrors=0`)
- Duplication Guard (`duplicate_guard.py scan --target src --target tests`): **PASS** (`new_target_groups=0`, `issues=0`)
- `#5 review_gate`: Pass 1 `AGY Opus` (`claude-opus-5-5-high`, `9bd9f3c0-b76b-4868-bdec-fa6ba5611f29`, `tool_calls: []`) 조건부 P1 3건 → 코덱 원문 근거 제시 + P1-2/P1-3·P2 안전성 2건 보강 후 Pass 2 `gpt-credit latest-sol high oauth_only` **`VERDICT: APPROVE_WITH_NOTES`** (P0/P1 0건)

## NOT_RUN / 잔여 확인 사항
- Steam 실게임 클라이언트(`The Scroll Of Taiwu`, AppID `838350`)에서 실제 `.sav` 파일 로드 후 게임 재실행 통합 테스트: **NOT_RUN**.
- 단독 Windows `.exe` GitHub Release(`ScrollOfTaiwuSaveEditor.exe`) 재업로드: **NOT_RUN** (통합 `HyupEditors.exe` 및 `hyupwiki.com/scroll-of-taiwu/editor/app/` 우선 동기화).
