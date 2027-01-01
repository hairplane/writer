/* ==========================================================================
- app.js (v8.03): 완성 본문·추가 단락 헤더 [✨ 맞춤법] 버튼 배치, BOM 9개 모듈 반영 및 글 전환·취소 시 검사 모드 연동
[BOM] index.html(v8.05) / core.js(v8.00) / sheet.js(v8.00) / api.js(v8.01) / spellcheck.js(v1.00) / app.js(v8.03) / core.css(v8.00) / style.css(v8.04) / mouse_edit.js(v8.00)
========================================================================== */

window._V_APP = "v8.03";

const STORAGE_KEY = "WRITER_STUDIO_DATA_V10";
const SPELLCHECK_STORAGE_KEY = "WRITER_STUDIO_SPELLCHECK";
const SECTION_SAVE_BTN_LABEL = "저장";
let isSpellcheckEnabled = false;
let isDirty = false;
let currentPostId = null;
let currentPostOrder = "";
let currentPostStatus = "구상중";
let currentPostImportant = "N";
let currentPostHidden = "N";
let previousPostBackup = null;

let currentFocusedKey = null;
let isImeComposing = false;

// 선택 글 정보 창 전용 취소/복원 히스토리 스택
let metaHistory = [];
let metaSavedSnapshot = null;

const SECTION_CONFIGS = [
  { key: 'snippets',  id: 'savedSnippets',  title: '예비 문단 보관',      minH: 60,  stat: true,  readTime: false, bullet: true,  sheetKey: '보관글' },
  { key: 'outline',   id: 'essayOutline',   title: '글의 흐름 구상',      minH: 70,  stat: false, readTime: false, bullet: true,  sheetKey: '글의구성' },
  { key: 'completed', id: 'completedText',  title: '완성 본문',           minH: 120, stat: true,  readTime: true,  bullet: false, sheetKey: '완성글' },
  { key: 'newDraft',  id: 'newDraftText',   title: '추가 단락',           minH: 80,  stat: true,  readTime: true,  bullet: false, sheetKey: '신규글' },
  { key: 'intent',    id: 'draftIntent',    title: '작성할 내용 (to AI)', minH: 50,  stat: true,  readTime: false, bullet: false, sheetKey: '글의의도' },
  { key: 'promptReq', id: 'promptReqText',  title: 'Prompt (to AI)',      minH: 50,  stat: true,  readTime: false, bullet: false, sheetKey: '요청내용' },
  { key: 'aiRefined', id: 'aiRefinedText',  title: 'AI 결과',             minH: 90,  stat: true,  readTime: true,  bullet: false, sheetKey: 'AI수정글', isAi: true }
];

const ALL_SECTION_KEYS = ['postList', 'meta', 'snippets', 'outline', 'completed', 'newDraft', 'api', 'intent', 'promptReq', 'aiRefined'];

const fieldMap = {};
const fieldState = {};
SECTION_CONFIGS.forEach(function(c) {
  fieldMap[c.key] = c.id;
});

function isDraftPostId(id) {
  return typeof id === 'string' && id.startsWith('DRAFT_');
}

function syncNewModeHighlight() {
  const metaBox = $('sec_meta');
  if (!metaBox) return;
  metaBox.classList.toggle('is-new-mode', isDraftPostId(currentPostId));
}

// 0-0. 전역 '오타 표시'(브라우저 기본 spellcheck) 토글 및 대상 입력창 일괄 반영
function getSpellcheckTargetIds() {
  const ids = ['essayTitleInput', 'postSummary'];
  SECTION_CONFIGS.forEach(function(cfg) {
    ids.push(cfg.id);
  });
  return ids;
}

function applySpellcheckState(enabled) {
  isSpellcheckEnabled = Boolean(enabled);
  const valStr = isSpellcheckEnabled ? 'true' : 'false';

  getSpellcheckTargetIds().forEach(function(id) {
    const el = $(id);
    if (!el) return;
    el.spellcheck = isSpellcheckEnabled;
    el.setAttribute('spellcheck', valStr);
  });

  const btn = $('btn-toggle-spellcheck');
  if (btn) {
    btn.classList.toggle('is-on', isSpellcheckEnabled);
    btn.setAttribute('aria-pressed', valStr);
    btn.title = isSpellcheckEnabled
      ? '오타 표시 켜짐 (클릭하여 브라우저 맞춤법 밑줄 끄기)'
      : '오타 표시 꺼짐 (클릭하여 브라우저 맞춤법 밑줄 켜기)';
  }
}

function initSpellcheckToggle() {
  let saved = false;
  try {
    saved = localStorage.getItem(SPELLCHECK_STORAGE_KEY) === 'on';
  } catch (e) {
    saved = false;
  }

  applySpellcheckState(saved);

  const btn = $('btn-toggle-spellcheck');
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1';
    btn.onclick = function() {
      const next = !isSpellcheckEnabled;
      try {
        localStorage.setItem(SPELLCHECK_STORAGE_KEY, next ? 'on' : 'off');
      } catch (e) {
        console.warn('[app.js] 오타 표시 상태 저장 실패:', e);
      }
      applySpellcheckState(next);
    };
  }
}

// 0. 실시간 9개 모듈 버전 감지 (호버 툴팁 + 클릭 팝오버)
function initBOMVersionDisplay() {
  const versionTag = document.querySelector('.version-tag');
  const popover = $('versionPopover');
  if (!versionTag) return;

  const htmlVer = versionTag.innerText.trim();
  const coreJsVer = window._V_CORE || '미적용';
  const sheetJsVer = window._V_SHEET || '미적용';
  const apiJsVer = window._V_API || '미적용';
  const spellcheckJsVer = window._V_SPELLCHECK || '미적용';
  const appJsVer = window._V_APP || '미적용';
  const mouseEditJsVer = window._V_MOUSE_EDIT || '미적용';

  const rootStyle = getComputedStyle(document.documentElement);
  const coreCssVer = (rootStyle.getPropertyValue('--v-core-css') || '').replace(/['"]/g, '').trim() || '미적용';
  const styleCssVer = (rootStyle.getPropertyValue('--v-style-css') || '').replace(/['"]/g, '').trim() || '미적용';

  const tooltipText = "[실시간 로드 BOM]\n" +
    "• HTML: " + htmlVer + "\n" +
    "• core.js: " + coreJsVer + " | sheet.js: " + sheetJsVer + "\n" +
    "• api.js: " + apiJsVer + " | spellcheck.js: " + spellcheckJsVer + "\n" +
    "• app.js: " + appJsVer + " | mouse_edit.js: " + mouseEditJsVer + "\n" +
    "• core.css: " + coreCssVer + " | style.css: " + styleCssVer;

  versionTag.title = tooltipText;

  if (popover) {
    popover.innerHTML = '<div class="version-popover-title">' +
      '<span>📦 모듈 버전 명세서 (BOM)</span>' +
      '</div>' +
      '<ul>' +
      '<li><span class="bom-name">index.html</span><span class="bom-val">' + htmlVer + '</span></li>' +
      '<li><span class="bom-name">core.js</span><span class="bom-val">' + coreJsVer + '</span></li>' +
      '<li><span class="bom-name">sheet.js</span><span class="bom-val">' + sheetJsVer + '</span></li>' +
      '<li><span class="bom-name">api.js</span><span class="bom-val">' + apiJsVer + '</span></li>' +
      '<li><span class="bom-name">spellcheck.js</span><span class="bom-val">' + spellcheckJsVer + '</span></li>' +
      '<li><span class="bom-name">app.js</span><span class="bom-val">' + appJsVer + '</span></li>' +
      '<li><span class="bom-name">core.css</span><span class="bom-val">' + coreCssVer + '</span></li>' +
      '<li><span class="bom-name">style.css</span><span class="bom-val">' + styleCssVer + '</span></li>' +
      '<li><span class="bom-name">mouse_edit.js</span><span class="bom-val">' + mouseEditJsVer + '</span></li>' +
      '</ul>';

    versionTag.onclick = function(e) {
      e.stopPropagation();
      popover.classList.toggle('show');
    };
  }
}

// 0-1. Mac 스타일 범용 커스텀 모달 엔진 (규칙 9 표준 준수)
function showMacAlert(title, message, callback) {
  const modal = $('unsaved-modal');
  if (!modal) return;

  $('modalTitle').innerText = title || "⚠️ 알림";
  $('modalDesc').innerText = message || "";

  const actions = $('modalActions');
  actions.innerHTML = '<button type="button" id="mac-modal-ok" class="btn btn-primary">확인</button>';

  modal.classList.remove('hidden');

  $('mac-modal-ok').onclick = function() {
    modal.classList.add('hidden');
    if (callback) callback();
  };
}

function showMacConfirm(title, message, onConfirm, onCancel, confirmText, isDanger, cancelText) {
  const modal = $('unsaved-modal');
  if (!modal) return;

  $('modalTitle').innerText = title || "⚠️ 확인";
  $('modalDesc').innerText = message || "진행하시겠습니까?";

  const confirmBtnClass = isDanger ? "btn btn-danger" : "btn btn-primary";
  const btnLabel = confirmText || "확인";
  const cancelLabel = cancelText || "취소";

  const actions = $('modalActions');
  actions.innerHTML = '<button type="button" id="mac-modal-cancel" class="btn btn-default">' + cancelLabel + '</button>' +
                      '<button type="button" id="mac-modal-confirm" class="' + confirmBtnClass + '">' + btnLabel + '</button>';

  modal.classList.remove('hidden');

  $('mac-modal-cancel').onclick = function() {
    modal.classList.add('hidden');
    if (onCancel) onCancel();
  };

  $('mac-modal-confirm').onclick = function() {
    modal.classList.add('hidden');
    if (onConfirm) onConfirm();
  };
}

// 0-1-1. 단일 이탈 확인 모달 (나가기·이동·새 글 작성·수정 취소 전면 통일)
function confirmExitWithoutSaving(onConfirm) {
  showMacConfirm(
    "⚠️ 나가기 확인",
    "저장되지 않은 변경사항이 있습니다.\n저장하지 않고 그대로 나가시겠습니까?",
    onConfirm,
    null,
    "그냥 나가기",
    true,
    "나가기 취소"
  );
}

// 0-2. 헤더 '전체 저장' / '수정 취소' 버튼 활성·비활성 동기화
function updateHeaderActionButtons() {
  const btnSave = $('btn-save-stay');
  const btnCancel = $('btn-cancel-work');
  if (btnSave) btnSave.disabled = !isDirty;
  if (btnCancel) btnCancel.disabled = !isDirty;
}

function recomputeDirtyState() {
  let dirty = false;

  if (metaSavedSnapshot && getMetaSnapshot() !== metaSavedSnapshot) {
    dirty = true;
  }

  if (!dirty) {
    for (let i = 0; i < SECTION_CONFIGS.length; i++) {
      const cfg = SECTION_CONFIGS[i];
      const el = $(cfg.id);
      if (el && fieldState[cfg.key] && el.value !== fieldState[cfg.key].currentSaved) {
        dirty = true;
        break;
      }
    }
  }

  isDirty = dirty;
  updateHeaderActionButtons();
}

// 0-3. 임시 새 글 항목 정리 및 정식 글 승격 헬퍼
function cleanupTemporaryDraftPosts(excludeId) {
  if (!Array.isArray(postListCache)) return;
  let removed = false;
  for (let i = postListCache.length - 1; i >= 0; i--) {
    const pid = postListCache[i].ID || postListCache[i].id || '';
    if (isDraftPostId(pid) && pid !== excludeId) {
      postListCache.splice(i, 1);
      removed = true;
    }
  }
  if (removed) {
    postListCache.forEach(function(p, idx) {
      p.순서 = idx + 1;
    });
  }
}

function ensureNewPostVisibleInList() {
  if ($('statusFilter')) $('statusFilter').value = '전체';
  if ($('category1Filter')) $('category1Filter').value = '전체';
  if (typeof updateCategory2Options === 'function') updateCategory2Options('전체');
  if ($('category2Filter')) $('category2Filter').value = '전체';

  if (typeof filterOnlyImportant !== 'undefined' && filterOnlyImportant) {
    filterOnlyImportant = false;
    if ($('btnFilterImportant')) $('btnFilterImportant').classList.remove('active-star');
  }
  if (typeof filterOnlyHidden !== 'undefined' && filterOnlyHidden) {
    filterOnlyHidden = false;
    if ($('btnFilterHidden')) $('btnFilterHidden').classList.remove('active-hidden');
  }
}

function syncDraftRowTitlePreview() {
  if (!isDraftPostId(currentPostId)) return;
  const draftPost = postListCache.find(function(p) {
    return (p.ID || p.id) === currentPostId;
  });
  if (!draftPost) return;

  const titleInputVal = $('essayTitleInput') ? $('essayTitleInput').value.trim() : '';
  draftPost.제목 = titleInputVal || '(새 글)';
  draftPost.title = draftPost.제목;
  renderPostList();
}

function commitNewPostFromDraft(titleVal) {
  const draftId = isDraftPostId(currentPostId) ? currentPostId : null;
  cleanupTemporaryDraftPosts(draftId);

  const finalId = "ID_" + new Date().getTime();
  currentPostId = finalId;
  currentPostOrder = 1;

  const statusVal = $('postStatusSelect') ? $('postStatusSelect').value : '구상중';
  const c1Val = $('postCategory1Select') ? ($('postCategory1Select').value.trim() || '미분류') : '미분류';
  const c2Val = $('postCategory2Select') ? ($('postCategory2Select').value.trim() || '미분류') : '미분류';
  const sDate = $('postStartDate') ? $('postStartDate').value.trim() : '';
  const eDate = $('postEndDate') ? $('postEndDate').value.trim() : '';
  const summaryVal = $('postSummary') ? $('postSummary').value.trim() : '';

  const builtObj = {
    ID: finalId,
    id: finalId,
    순서: 1,
    상황: statusVal,
    status: statusVal,
    중요: currentPostImportant,
    important: currentPostImportant,
    숨김: currentPostHidden,
    hidden: currentPostHidden,
    분류1: c1Val,
    category1: c1Val,
    분류2: c2Val,
    category2: c2Val,
    제목: titleVal,
    title: titleVal,
    작성시작일: sDate,
    startDate: sDate,
    작성완료일: eDate,
    endDate: eDate,
    요약: summaryVal,
    summary: summaryVal,
    글의구성: $('essayOutline') ? $('essayOutline').value : '',
    완성글: $('completedText') ? $('completedText').value : '',
    신규글: $('newDraftText') ? $('newDraftText').value : '',
    글의의도: $('draftIntent') ? $('draftIntent').value : '',
    요청내용: $('promptReqText') ? $('promptReqText').value : '',
    AI수정글: $('aiRefinedText') ? $('aiRefinedText').value : '',
    보관글: $('savedSnippets') ? $('savedSnippets').value : ''
  };

  const draftIdx = draftId
    ? postListCache.findIndex(function(p) { return (p.ID || p.id) === draftId; })
    : -1;

  if (draftIdx !== -1) {
    postListCache[draftIdx] = builtObj;
  } else {
    postListCache.unshift(builtObj);
  }

  postListCache.forEach(function(p, idx) {
    p.순서 = idx + 1;
  });

  currentPostStatus = statusVal;
  previousPostBackup = null;
  if ($('essayTitleInput')) $('essayTitleInput').placeholder = '';
  syncNewModeHighlight();

  if (typeof pushPostListHistory === 'function') pushPostListHistory();
  if (typeof populateCategoryFilters === 'function') populateCategoryFilters();
  populateMetaCategoryDropdowns(c1Val, c2Val);
  renderPostList();

  return builtObj;
}

// 1. 집필 섹션 동적 DOM 생성 (전 창 '저장' 버튼 배치, '추가 단락' 뒤 'API 키 설정' 배치, Prompt 창에 '✨ AI 실행' 배치)
function buildEditorSections() {
  const container = $('editor-container');
  const apiBox = $('sec_api');
  if (!container) return;

  container.innerHTML = '';

  SECTION_CONFIGS.forEach(function(cfg) {
    const sec = document.createElement('div');
    sec.id = 'sec_' + cfg.key;
    sec.className = 'editor-section';

    const hdr = document.createElement('div');
    hdr.id = 'hdr_' + cfg.key;
    hdr.className = 'section-header-line';

    let rightButtons = '';
    if (cfg.key === 'completed' || cfg.key === 'newDraft') {
      rightButtons += '<button type="button" id="btn-spell-' + cfg.key + '" class="btn-spellcheck-ai" onclick="runAiSpellcheck(\'' + cfg.key + '\')" title="AI 맞춤법 검사">✨ 맞춤법</button>';
    }
    if (cfg.key === 'promptReq') {
      rightButtons += '<button type="button" class="btn-ai-req" onclick="requestAiRefine()" title="Gemini AI 실행">✨ AI 실행</button>';
    }
    rightButtons += '<button type="button" id="copyBtn_' + cfg.key + '" class="btn-copy" onclick="copyContent(\'' + cfg.id + '\', this)">📋 복사</button>';

    hdr.innerHTML = '<div class="section-header-left">' +
      '<button type="button" id="arrow_' + cfg.key + '" class="btn-section-toggle" onclick="toggleSection(\'' + cfg.key + '\')" title="열림/숨김">−</button>' +
      '<span class="section-title" id="title_' + cfg.key + '" onclick="toggleFocusView(\'' + cfg.key + '\')" title="클릭 시 단독 집중 모드">' + cfg.title + '</span>' +
      '<button type="button" id="btn-save-field-' + cfg.key + '" class="btn-meta-apply" onclick="saveFieldChanges(\'' + cfg.key + '\')" title="수정된 내용을 목록 및 구글 시트에 즉시 반영" disabled>' + SECTION_SAVE_BTN_LABEL + '</button>' +
      '</div>' +
      '<div style="display:flex; align-items:center; gap:4px;">' +
      rightButtons +
      '</div>';

    const body = document.createElement('div');
    body.id = 'body_' + cfg.key;
    body.className = 'editor-content-wrap';

    const bgStyle = cfg.isAi ? 'background-color: #f8fafc;' : '';
    const bulletAttr = cfg.bullet ? 'onkeydown="handleBulletEnter(event, this)"' : '';
    const spellAttr = 'spellcheck="' + (isSpellcheckEnabled ? 'true' : 'false') + '"';
    const statHtml = cfg.stat ? '<span class="stat-info" id="stat_' + cfg.key + '">0자</span>' : '<span></span>';

    body.innerHTML = '<textarea id="' + cfg.id + '" class="flat-textarea" style="min-height:' + cfg.minH + 'px; ' + bgStyle + '" ' + spellAttr + ' ' + bulletAttr + ' oninput="handleFieldInput(\'' + cfg.key + '\', event)"></textarea>' +
      '<div class="editor-bottom-toolbar">' +
      statHtml +
      '<div class="restore-group">' +
      '<button type="button" id="btn-undo-' + cfg.key + '" class="btn-restore-icon" onclick="undoField(\'' + cfg.key + '\')" disabled>↺ 취소</button>' +
      '<button type="button" id="btn-restore-' + cfg.key + '" class="btn-restore-icon" onclick="restoreSaved(\'' + cfg.key + '\')" disabled>⟲ 최근 저장 상태로</button>' +
      '</div>' +
      '</div>';

    sec.appendChild(hdr);
    sec.appendChild(body);
    container.appendChild(sec);

    if (cfg.key === 'newDraft' && apiBox) {
      container.appendChild(apiBox);
    }
  });
}

function toggleSection(key) {
  executeToggleSection(key);
}

function toggleAllSections() {
  if (document.body.classList.contains('mode-focus')) {
    if (currentFocusedKey) toggleFocusView(currentFocusedKey);
  }

  const anyOpen = ALL_SECTION_KEYS.some(function(k) {
    const el = $('body_' + k);
    return el && el.style.display !== 'none';
  });

  ALL_SECTION_KEYS.forEach(function(k) {
    const el = $('body_' + k);
    if (!el) return;
    const isCurrentlyClosed = el.style.display === 'none';
    if (anyOpen && !isCurrentlyClosed) {
      executeToggleSection(k);
    } else if (!anyOpen && isCurrentlyClosed) {
      executeToggleSection(k);
    }
  });

  if (!anyOpen) {
    resizeAllTextareas();
  }
}

// 특정 섹션을 고정 헤더 바로 아래(최상단)로 애니메이션 없이 즉시 배치
function scrollSectionToTopInstant(key) {
  const sec = $('sec_' + key);
  if (!sec) return;

  const header = document.querySelector('header.mac-window-header');
  const headerH = header ? header.offsetHeight : 0;

  const secRect = sec.getBoundingClientRect();
  const currentScrollY = window.pageYOffset || document.documentElement.scrollTop || 0;
  const targetScrollY = Math.max(0, secRect.top + currentScrollY - headerH - 4);

  window.scrollTo(0, targetScrollY);
}

function toggleFocusView(key, manageHistory = true) {
  const prevFocusedKey = currentFocusedKey;
  currentFocusedKey = executeToggleFocusView(
    key,
    ALL_SECTION_KEYS,
    SECTION_CONFIGS,
    currentFocusedKey,
    manageHistory,
    function() {
      resizeAllTextareas();
      // 집중 모드 해제 직후 브라우저 페인트 전에 동기적으로 최상단 좌표 계산 및 즉시 적용
      if (prevFocusedKey) {
        scrollSectionToTopInstant(prevFocusedKey);
      }
    },
    null
  );
}

window.addEventListener('popstate', function() {
  if (currentFocusedKey) toggleFocusView(currentFocusedKey, false);
});

function markDirty() {
  isDirty = true;
  updateHeaderActionButtons();
}

function resizeAllTextareas(skipFocused) {
  if (document.body.classList.contains('mode-focus')) return;
  const activeEl = document.activeElement;
  SECTION_CONFIGS.forEach(function(cfg) {
    const el = $(cfg.id);
    if (!el) return;
    if (skipFocused && (el === activeEl || isImeComposing)) return;
    autoResizeTextarea(el, cfg.minH);
  });
}

function updateFieldToolbarButtons(key) {
  const undoBtn = $('btn-undo-' + key);
  const restoreBtn = $('btn-restore-' + key);
  const saveBtn = $('btn-save-field-' + key);
  if (!fieldState[key]) return;

  const cfg = SECTION_CONFIGS.find(function(c) { return c.key === key; });
  const el = $(cfg.id);
  const currentVal = el ? el.value : '';

  const canUndo = fieldState[key].history.length > 1;
  const canRestore = currentVal !== fieldState[key].currentSaved;

  if (undoBtn) undoBtn.disabled = !canUndo;
  if (restoreBtn) restoreBtn.disabled = !canRestore;

  if (saveBtn && saveBtn.innerText === SECTION_SAVE_BTN_LABEL) {
    saveBtn.disabled = !canRestore;
  }
}

function updateAllFieldToolbarButtons() {
  SECTION_CONFIGS.forEach(function(cfg) {
    updateFieldToolbarButtons(cfg.key);
  });
}

function initFieldStates() {
  SECTION_CONFIGS.forEach(function(cfg) {
    const el = $(cfg.id);
    const val = el ? el.value : '';
    fieldState[cfg.key] = {
      currentSaved: val,
      history: [val]
    };
  });
  updateAllFieldToolbarButtons();
}

function handleFieldInput(key, e) {
  const cfg = SECTION_CONFIGS.find(function(c) { return c.key === key; });
  const el = $(cfg.id);
  if (!el) return;

  const val = el.value;
  const stack = fieldState[key].history;
  if (stack[stack.length - 1] !== val) {
    stack.push(val);
    if (stack.length > 50) stack.shift();
  }

  // 한글 IME 조합 중에는 textarea 높이 리셋(autoResizeTextarea)을 보류하여 모바일 조합 깨짐 방지
  const ev = e || window.event;
  const composingNow = isImeComposing || Boolean(ev && (ev.isComposing || ev.inputType === 'insertCompositionText'));
  if (!composingNow) {
    autoResizeTextarea(el, cfg.minH);
  }
  updateStat(key, val);
  updateFieldToolbarButtons(key);
  recomputeDirtyState();
}

function undoField(key) {
  const cfg = SECTION_CONFIGS.find(function(c) { return c.key === key; });
  const el = $(cfg.id);
  if (!el || !fieldState[key]) return;

  const stack = fieldState[key].history;
  if (stack.length > 1) {
    if (typeof closeSpellcheckMode === 'function') closeSpellcheckMode(key);
    stack.pop();
    el.value = stack[stack.length - 1];
    autoResizeTextarea(el, cfg.minH);
    updateStat(key, el.value);
    updateFieldToolbarButtons(key);
    recomputeDirtyState();
  } else {
    showMacAlert('안내', '되돌릴 이전 입력 내용이 없습니다.');
  }
}

function restoreSaved(key) {
  const cfg = SECTION_CONFIGS.find(function(c) { return c.key === key; });
  const el = $(cfg.id);
  if (!el || !fieldState[key]) return;

  const targetVal = fieldState[key].currentSaved;
  if (el.value === targetVal) {
    return showMacAlert('안내', '이미 최근 저장된 상태와 동일합니다.');
  }

  if (typeof closeSpellcheckMode === 'function') closeSpellcheckMode(key);
  fieldState[key].history.push(targetVal);
  el.value = targetVal;
  autoResizeTextarea(el, cfg.minH);
  updateStat(key, targetVal);
  updateFieldToolbarButtons(key);
  recomputeDirtyState();
}

// 1-1. 집필 창별 개별 '저장' 처리
function saveFieldChanges(key) {
  const cfg = SECTION_CONFIGS.find(function(c) { return c.key === key; });
  if (!cfg) return;
  const el = $(cfg.id);
  if (!el) return;

  const titleVal = $('essayTitleInput') ? $('essayTitleInput').value.trim() : '';
  if (!titleVal) return showMacAlert('확인 필요', '글 제목을 입력해주세요.');

  const btnSave = $('btn-save-field-' + key);

  if (currentPostId && !isDraftPostId(currentPostId) && fieldState[key] && el.value === fieldState[key].currentSaved) {
    if (btnSave) {
      const origText = SECTION_SAVE_BTN_LABEL;
      const origBg = btnSave.style.backgroundColor;
      btnSave.innerText = '수정 사항 없음';
      btnSave.style.backgroundColor = '#64748b';
      btnSave.disabled = true;

      setTimeout(function() {
        btnSave.innerText = origText;
        btnSave.style.backgroundColor = origBg;
        updateFieldToolbarButtons(key);
      }, 1200);
    }
    return;
  }

  const val = el.value;

  if (!currentPostId || isDraftPostId(currentPostId)) {
    commitNewPostFromDraft(titleVal);
  } else {
    const targetPost = postListCache.find(function(p) {
      return (p.ID || p.id) === currentPostId;
    });

    if (targetPost) {
      targetPost[cfg.sheetKey] = val;
      targetPost[cfg.key] = val;
    }
  }

  localStorage.setItem(POSTS_CACHE_KEY, JSON.stringify(postListCache));

  const currentPost = postListCache.find(function(p) { return (p.ID || p.id) === currentPostId; });
  if (currentPost && typeof sendPostMetaUpdate === 'function') {
    sendPostMetaUpdate(currentPost);
  }

  if (fieldState[key]) {
    fieldState[key].currentSaved = val;
  }

  metaSavedSnapshot = getMetaSnapshot();
  updateMetaToolbarButtons();
  updateFieldToolbarButtons(key);
  recomputeDirtyState();

  if (btnSave) {
    const origText = SECTION_SAVE_BTN_LABEL;
    const origBg = btnSave.style.backgroundColor;
    btnSave.innerText = '✓ 반영됨';
    btnSave.style.backgroundColor = '#16a34a';
    btnSave.disabled = true;

    setTimeout(function() {
      btnSave.innerText = origText;
      btnSave.style.backgroundColor = origBg;
      updateFieldToolbarButtons(key);
    }, 1200);
  }
}

function updateStat(key, text) {
  const cfg = SECTION_CONFIGS.find(function(c) { return c.key === key; });
  if (!cfg || !cfg.stat) return;
  const statEl = $('stat_' + key);
  if (!statEl) return;

  const len = text.length;
  if (cfg.readTime) {
    const readingTime = Math.ceil(len / 400);
    statEl.innerText = len.toLocaleString() + '자 (약 ' + readingTime + '분)';
  } else {
    statEl.innerText = len.toLocaleString() + '자';
  }
}

function updateAllStats() {
  SECTION_CONFIGS.forEach(function(cfg) {
    const el = $(cfg.id);
    if (el) updateStat(cfg.key, el.value);
  });
}

// 2. '경과' 일수 자동 계산 헬퍼 및 날짜 문자열 포맷터
function parseCustomDate(str) {
  if (!str) return null;
  const cleaned = String(str).replace(/[^0-9]/g, '');
  if (cleaned.length === 8) {
    const y = parseInt(cleaned.substring(0, 4), 10);
    const m = parseInt(cleaned.substring(4, 6), 10) - 1;
    const d = parseInt(cleaned.substring(6, 8), 10);
    const dateObj = new Date(y, m, d);
    if (!isNaN(dateObj.getTime())) return dateObj;
  }
  const fallback = new Date(str);
  return isNaN(fallback.getTime()) ? null : fallback;
}

function getTodayString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

// 2-1. '완료' 여부에 따른 완료일 입력칸 활성/비활성 및 자동 비움/채움 동기화
function syncEndDateFieldState() {
  const statusSelect = $('postStatusSelect');
  const endDateInput = $('postEndDate');
  if (!statusSelect || !endDateInput) return;

  const status = statusSelect.value.trim();
  if (status === '완료') {
    endDateInput.readOnly = false;
    endDateInput.style.backgroundColor = '#ffffff';
    endDateInput.style.color = '#0f172a';
    endDateInput.placeholder = 'YYYYMMDD';
    if (!endDateInput.value.trim()) {
      endDateInput.value = getTodayString();
    }
  } else {
    endDateInput.value = '';
    endDateInput.readOnly = true;
    endDateInput.style.backgroundColor = '#f1f5f9';
    endDateInput.style.color = '#94a3b8';
    endDateInput.placeholder = '-';
  }
}

function updateElapsedDays() {
  const elapsedEl = $('postElapsedDays');
  if (!elapsedEl) return;

  const sVal = $('postStartDate') ? $('postStartDate').value.trim() : '';
  const eVal = $('postEndDate') ? $('postEndDate').value.trim() : '';
  const status = $('postStatusSelect') ? $('postStatusSelect').value.trim() : '구상중';

  const sDate = parseCustomDate(sVal);
  if (!sDate) {
    elapsedEl.value = '-';
    return;
  }

  let targetDate;
  if (status === '완료') {
    const eDate = parseCustomDate(eVal);
    targetDate = eDate || new Date();
  } else {
    targetDate = new Date();
  }

  const dStart = new Date(sDate.getFullYear(), sDate.getMonth(), sDate.getDate());
  const dTarget = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate());

  const diffMs = dTarget - dStart;
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  elapsedEl.value = diffDays + '일';
}

// 2-2. '선택 글 정보' 창의 분류1 및 분류2 datalist 연동 (분류2 종속 필터링)
function updateMetaCategory2Options(preferredVal) {
  const c1Input = $('postCategory1Select');
  const c2Input = $('postCategory2Select');
  const c2Datalist = $('category2Datalist');
  if (!c2Datalist) return;

  const selectedC1 = c1Input ? (c1Input.value.trim() || '미분류') : '미분류';
  const targetVal = (preferredVal !== undefined && preferredVal !== '') ? preferredVal : (c2Input && c2Input.value.trim() ? c2Input.value.trim() : '미분류');
  const c2Set = new Set(['미분류']);

  if (Array.isArray(postListCache)) {
    postListCache.forEach(function(item) {
      const c1 = (item.분류1 || item.category1 || item.분류 || item.category || '미분류').trim();
      const c2 = (item.분류2 || item.category2 || '').trim();
      if (!c2) return;

      if (!selectedC1 || selectedC1 === '미분류' || c1 === selectedC1) {
        c2Set.add(c2);
      }
    });
  }

  c2Datalist.innerHTML = '';
  Array.from(c2Set).sort().forEach(function(val) {
    const opt = document.createElement('option');
    opt.value = val;
    c2Datalist.appendChild(opt);
  });

  if (c2Input && preferredVal !== undefined) {
    c2Input.value = targetVal;
  }
}

function populateMetaCategoryDropdowns(selectedCat1, selectedCat2) {
  const c1Input = $('postCategory1Select');
  const c1Datalist = $('category1Datalist');
  if (!c1Datalist) return;

  const curC1 = (selectedCat1 !== undefined && selectedCat1 !== '') ? selectedCat1 : (c1Input && c1Input.value.trim() ? c1Input.value.trim() : '미분류');
  const curC2 = (selectedCat2 !== undefined && selectedCat2 !== '') ? selectedCat2 : ($('postCategory2Select') && $('postCategory2Select').value.trim() ? $('postCategory2Select').value.trim() : '미분류');

  const c1Set = new Set(['미분류']);
  if (Array.isArray(postListCache)) {
    postListCache.forEach(function(item) {
      const c1 = (item.분류1 || item.category1 || item.분류 || item.category || '').trim();
      if (c1) c1Set.add(c1);
    });
  }

  c1Datalist.innerHTML = '';
  Array.from(c1Set).sort().forEach(function(val) {
    const opt = document.createElement('option');
    opt.value = val;
    c1Datalist.appendChild(opt);
  });

  if (c1Input) {
    c1Input.value = curC1;
  }

  updateMetaCategory2Options(curC2);
}

// 2-3. '선택 글 정보' 창 전용 히스토리 및 UI 동기화
function getMetaSnapshot() {
  return JSON.stringify({
    title: $('essayTitleInput') ? $('essayTitleInput').value : '',
    status: $('postStatusSelect') ? $('postStatusSelect').value : '구상중',
    cat1: $('postCategory1Select') ? ($('postCategory1Select').value.trim() || '미분류') : '미분류',
    cat2: $('postCategory2Select') ? ($('postCategory2Select').value.trim() || '미분류') : '미분류',
    startDate: $('postStartDate') ? $('postStartDate').value : '',
    endDate: $('postEndDate') ? $('postEndDate').value : '',
    summary: $('postSummary') ? $('postSummary').value : '',
    important: currentPostImportant,
    hidden: currentPostHidden
  });
}

function applyMetaSnapshot(snapStr) {
  try {
    const data = JSON.parse(snapStr);
    if ($('essayTitleInput')) $('essayTitleInput').value = data.title;
    if ($('postStatusSelect')) $('postStatusSelect').value = data.status;
    populateMetaCategoryDropdowns(data.cat1 || '미분류', data.cat2 || '미분류');
    if ($('postStartDate')) $('postStartDate').value = data.startDate;
    if ($('postEndDate')) $('postEndDate').value = data.endDate;
    if ($('postSummary')) $('postSummary').value = data.summary;
    currentPostStatus = data.status;
    currentPostImportant = data.important;
    currentPostHidden = data.hidden;
    updateMetaIcons();
    syncEndDateFieldState();
    updateElapsedDays();
    syncDraftRowTitlePreview();
  } catch (e) {
    console.error("[app.js] 메타 스냅샷 복원 실패:", e);
  }
}

function initMetaHistory() {
  const snap = getMetaSnapshot();
  metaSavedSnapshot = snap;
  metaHistory = [snap];
  updateMetaToolbarButtons();
}

function pushMetaHistory() {
  syncEndDateFieldState();
  updateElapsedDays();
  syncDraftRowTitlePreview();
  const snap = getMetaSnapshot();
  if (metaHistory[metaHistory.length - 1] !== snap) {
    metaHistory.push(snap);
    if (metaHistory.length > 50) metaHistory.shift();
  }
  updateMetaToolbarButtons();
  recomputeDirtyState();
}

function updateMetaToolbarButtons() {
  const undoBtn = $('btn-undo-meta');
  const restoreBtn = $('btn-restore-meta');
  const applyBtn = $('btn-meta-apply');

  const canUndo = metaHistory.length > 1;
  const currentSnap = getMetaSnapshot();
  const canRestore = Boolean(metaSavedSnapshot && (currentSnap !== metaSavedSnapshot));

  if (undoBtn) undoBtn.disabled = !canUndo;
  if (restoreBtn) restoreBtn.disabled = !canRestore;

  if (applyBtn && applyBtn.innerText === SECTION_SAVE_BTN_LABEL) {
    applyBtn.disabled = !canRestore;
  }
}

function undoMeta() {
  if (metaHistory.length > 1) {
    metaHistory.pop();
    const prevSnap = metaHistory[metaHistory.length - 1];
    applyMetaSnapshot(prevSnap);
    updateMetaToolbarButtons();
    recomputeDirtyState();
  } else {
    showMacAlert('안내', '되돌릴 이전 정보 입력 내역이 없습니다.');
  }
}

function restoreSavedMeta() {
  if (!metaSavedSnapshot) return;
  const currentSnap = getMetaSnapshot();
  if (currentSnap === metaSavedSnapshot) {
    return showMacAlert('안내', '이미 최근 저장된 상태와 동일합니다.');
  }

  metaHistory.push(metaSavedSnapshot);
  applyMetaSnapshot(metaSavedSnapshot);
  updateMetaToolbarButtons();
  recomputeDirtyState();
}

function updateMetaIcons() {
  const starBtn = $('btnMetaStar');
  const hiddenBtn = $('btnMetaHidden');

  if (starBtn) {
    const isImp = currentPostImportant === 'Y';
    starBtn.innerText = isImp ? '⭐' : '☆';
    starBtn.className = 'btn-filter-icon' + (isImp ? ' active-star is-important' : '');
  }

  if (hiddenBtn) {
    const isHid = currentPostHidden === 'Y';
    hiddenBtn.innerText = isHid ? '🕶️' : '👓';
    hiddenBtn.className = 'btn-filter-icon' + (isHid ? ' active-hidden is-hidden' : '');
  }
}

function toggleMetaImportant() {
  currentPostImportant = currentPostImportant === 'Y' ? 'N' : 'Y';
  updateMetaIcons();
  pushMetaHistory();
}

function toggleMetaHidden() {
  currentPostHidden = currentPostHidden === 'Y' ? 'N' : 'Y';
  updateMetaIcons();
  pushMetaHistory();
}

// 3. '저장' 버튼 (선택 글 정보): 목록 및 구글 시트에 즉시 반영
function applyMetaChanges() {
  const titleVal = $('essayTitleInput').value.trim();
  if (!titleVal) return showMacAlert('확인 필요', '글 제목을 입력해주세요.');

  if (currentPostId && !isDraftPostId(currentPostId) && metaSavedSnapshot && getMetaSnapshot() === metaSavedSnapshot) {
    const btnApply = $('btn-meta-apply');
    if (btnApply) {
      const origText = SECTION_SAVE_BTN_LABEL;
      const origBg = btnApply.style.backgroundColor;
      btnApply.innerText = '수정 사항 없음';
      btnApply.style.backgroundColor = '#64748b';
      btnApply.disabled = true;

      setTimeout(function() {
        btnApply.innerText = origText;
        btnApply.style.backgroundColor = origBg;
        updateMetaToolbarButtons();
      }, 1200);
    }
    return;
  }

  const statusVal = $('postStatusSelect').value;
  const c1Val = $('postCategory1Select') ? ($('postCategory1Select').value.trim() || '미분류') : '미분류';
  const c2Val = $('postCategory2Select') ? ($('postCategory2Select').value.trim() || '미분류') : '미분류';
  const sDate = $('postStartDate').value.trim();
  const eDate = $('postEndDate').value.trim();
  const summaryVal = $('postSummary').value.trim();

  if (!currentPostId || isDraftPostId(currentPostId)) {
    commitNewPostFromDraft(titleVal);
  } else {
    const targetPost = postListCache.find(function(p) {
      return (p.ID || p.id) === currentPostId;
    });

    if (targetPost) {
      targetPost.제목 = titleVal;
      targetPost.title = titleVal;
      targetPost.상황 = statusVal;
      targetPost.status = statusVal;
      targetPost.분류1 = c1Val;
      targetPost.category1 = c1Val;
      targetPost.분류2 = c2Val;
      targetPost.category2 = c2Val;
      targetPost.중요 = currentPostImportant;
      targetPost.important = currentPostImportant;
      targetPost.숨김 = currentPostHidden;
      targetPost.hidden = currentPostHidden;
      targetPost.작성시작일 = sDate;
      targetPost.startDate = sDate;
      targetPost.작성완료일 = eDate;
      targetPost.endDate = eDate;
      targetPost.요약 = summaryVal;
      targetPost.summary = summaryVal;
    }

    currentPostStatus = statusVal;
    if (typeof pushPostListHistory === 'function') pushPostListHistory();
    if (typeof populateCategoryFilters === 'function') populateCategoryFilters();
    populateMetaCategoryDropdowns(c1Val, c2Val);
    renderPostList();
  }

  localStorage.setItem(POSTS_CACHE_KEY, JSON.stringify(postListCache));

  const currentPost = postListCache.find(function(p) { return (p.ID || p.id) === currentPostId; });
  if (currentPost && typeof sendPostMetaUpdate === 'function') {
    sendPostMetaUpdate(currentPost);
  }

  metaSavedSnapshot = getMetaSnapshot();
  updateMetaToolbarButtons();
  updateElapsedDays();
  recomputeDirtyState();

  const btnApply = $('btn-meta-apply');
  if (btnApply) {
    const origText = SECTION_SAVE_BTN_LABEL;
    const origBg = btnApply.style.backgroundColor;
    btnApply.innerText = '✓ 반영됨';
    btnApply.style.backgroundColor = '#16a34a';
    btnApply.disabled = true;

    setTimeout(function() {
      btnApply.innerText = origText;
      btnApply.style.backgroundColor = origBg;
      updateMetaToolbarButtons();
    }, 1200);
  }
}

// 3-1. '선택 글 삭제' 버튼: 현재 글 영구 삭제 처리
function deleteCurrentPost() {
  if (!currentPostId) {
    return showMacAlert('안내', '삭제할 글이 선택되어 있지 않습니다.');
  }

  const postTitle = $('essayTitleInput').value.trim() || "현재 글";
  const confirmMsg = "'" + postTitle + "'을(를) 정말로 영구 삭제하시겠습니까?\n삭제 후에는 복구할 수 없습니다.";

  showMacConfirm(
    "🗑️ 글 영구 삭제",
    confirmMsg,
    function() {
      const deletedId = currentPostId;
      const wasDraft = isDraftPostId(deletedId);
      const targetIdx = postListCache.findIndex(function(p) { return (p.ID || p.id) === deletedId; });

      if (targetIdx !== -1) {
        postListCache.splice(targetIdx, 1);
        postListCache.forEach(function(p, idx) {
          p.순서 = idx + 1;
        });
        localStorage.setItem(POSTS_CACHE_KEY, JSON.stringify(postListCache));
        if (typeof pushPostListHistory === 'function') pushPostListHistory();
        if (typeof populateCategoryFilters === 'function') populateCategoryFilters();
        renderPostList();

        if (!wasDraft && typeof deletePostFromSheet === 'function') {
          deletePostFromSheet(deletedId);
        }

        if (postListCache.length > 0) {
          selectPost(postListCache[0]);
        } else {
          startNewPostSetup();
        }

        showMacAlert('삭제 완료', '글이 성공적으로 영구 삭제되었습니다.');
      }
    },
    null,
    "삭제",
    true
  );
}

// 4. 새 글 작성: 목록 최상단 새 글 행 즉시 추가·선택 및 제목 칸 '(새 글)' placeholder 표기
function enterNewPostMode() {
  if (isDirty) {
    confirmExitWithoutSaving(function() {
      startNewPostSetup();
    });
  } else {
    startNewPostSetup();
  }
}

function startNewPostSetup() {
  if (typeof closeAllSpellcheckModes === 'function') closeAllSpellcheckModes();
  const alreadyInDraft = isDraftPostId(currentPostId);
  if (!alreadyInDraft && currentPostId) {
    previousPostBackup = postListCache.find(function(p) { return (p.ID || p.id) === currentPostId; }) || null;
  }

  cleanupTemporaryDraftPosts(null);
  ensureNewPostVisibleInList();

  const tempDraftId = "DRAFT_" + new Date().getTime();
  const todayStr = getTodayString();

  currentPostId = tempDraftId;
  currentPostOrder = 1;
  currentPostStatus = "구상중";
  currentPostImportant = "N";
  currentPostHidden = "N";

  const draftRowItem = {
    ID: tempDraftId,
    id: tempDraftId,
    순서: 1,
    상황: "구상중",
    status: "구상중",
    중요: "N",
    important: "N",
    숨김: "N",
    hidden: "N",
    분류1: "미분류",
    category1: "미분류",
    분류2: "미분류",
    category2: "미분류",
    제목: "(새 글)",
    title: "(새 글)",
    작성시작일: todayStr,
    startDate: todayStr,
    작성완료일: "",
    endDate: "",
    요약: "",
    summary: "",
    글의구성: "",
    완성글: "",
    신규글: "",
    글의의도: "",
    요청내용: "",
    AI수정글: "",
    보관글: ""
  };

  postListCache.unshift(draftRowItem);
  postListCache.forEach(function(p, idx) {
    p.순서 = idx + 1;
  });

  if ($('essayTitleInput')) {
    $('essayTitleInput').value = '';
    $('essayTitleInput').placeholder = '(새 글)';
  }
  if ($('postStatusSelect')) $('postStatusSelect').value = '구상중';
  populateMetaCategoryDropdowns('미분류', '미분류');
  if ($('postStartDate')) $('postStartDate').value = todayStr;
  if ($('postEndDate')) $('postEndDate').value = '';
  if ($('postSummary')) $('postSummary').value = '';

  updateMetaIcons();
  syncEndDateFieldState();
  updateElapsedDays();
  syncNewModeHighlight();

  SECTION_CONFIGS.forEach(function(cfg) {
    const el = $(cfg.id);
    if (el) el.value = '';
  });

  initFieldStates();
  initMetaHistory();
  updateAllStats();
  resizeAllTextareas();
  renderPostList();
  isDirty = false;
  updateHeaderActionButtons();

  const listRowsEl = $('list_postRows');
  if (listRowsEl) listRowsEl.scrollTop = 0;
}

// 5. 게시글 선택 및 로드
function selectPost(post) {
  if (typeof closeAllSpellcheckModes === 'function') closeAllSpellcheckModes();
  const targetId = post.ID || post.id || '';
  cleanupTemporaryDraftPosts(targetId);

  if (!isDraftPostId(targetId)) {
    previousPostBackup = null;
  }

  currentPostId = targetId;
  currentPostOrder = post.순서 !== undefined ? post.순서 : '';
  currentPostStatus = (post.상황 || post.status || '구상중').trim();
  currentPostImportant = String(post.중요 || post.important || 'N').trim().toUpperCase() === 'Y' ? 'Y' : 'N';
  currentPostHidden = String(post.숨김 || post.hidden || 'N').trim().toUpperCase() === 'Y' ? 'Y' : 'N';

  if ($('essayTitleInput')) {
    const isDraft = isDraftPostId(targetId);
    const rawTitle = post.제목 || post.title || '';
    $('essayTitleInput').value = (isDraft && rawTitle === '(새 글)') ? '' : rawTitle;
    $('essayTitleInput').placeholder = isDraft ? '(새 글)' : '';
  }
  if ($('postStatusSelect')) $('postStatusSelect').value = currentPostStatus;

  const c1Val = post.분류1 || post.category1 || post.분류 || post.category || '미분류';
  const c2Val = post.분류2 || post.category2 || '미분류';
  populateMetaCategoryDropdowns(c1Val, c2Val);

  let sDate = post.작성시작일 !== undefined ? post.작성시작일 : (post['작성 시작일'] || post['작성\n시작일'] || post.startDate || '');
  let eDate = post.작성완료일 !== undefined ? post.작성완료일 : (post['작성 완료일'] || post['작성\n완료일'] || post.endDate || '');
  let sumText = post.요약 !== undefined ? post.요약 : (post.summary || '');

  if (currentPostStatus !== '완료') {
    eDate = '';
  }

  if ($('postStartDate')) $('postStartDate').value = sDate;
  if ($('postEndDate')) $('postEndDate').value = eDate;
  if ($('postSummary')) $('postSummary').value = sumText;

  updateMetaIcons();
  syncEndDateFieldState();
  updateElapsedDays();
  syncNewModeHighlight();

  $('essayOutline').value  = post.글의구성 || post['글의 구성'] || post['글의\n구성'] || post.outline || '';
  $('completedText').value = post.완성글 || post['완성 글'] || post['완성\n글'] || post.completed || '';
  $('newDraftText').value  = post.신규글 || post['신규 글'] || post['신규\n글'] || post.newDraft || '';
  $('draftIntent').value   = post.글의의도 || post['글의 의도'] || post['글의\n의도'] || post.intent || '';
  $('promptReqText').value = post.요청내용 || post['요청 내용'] || post['요청\n내용'] || post.promptReq || '';
  $('aiRefinedText').value = post.AI수정글 || post['AI 수정 글'] || post['AI수정 글'] || post.aiRefined || '';
  $('savedSnippets').value = post.보관글 || post['보관 글'] || post['보관\n글'] || post.snippets || '';

  initFieldStates();
  initMetaHistory();
  updateAllStats();
  resizeAllTextareas();
  renderPostList();
  isDirty = false;
  updateHeaderActionButtons();
}

// 6. 작업 저장 (전체 저장)
function saveWork(mode) {
  const titleVal = $('essayTitleInput').value.trim();
  if (!titleVal) return showMacAlert('확인 필요', '글 제목을 입력해주세요.');

  if (!currentPostId || isDraftPostId(currentPostId)) {
    commitNewPostFromDraft(titleVal);
  }

  const c1Val = $('postCategory1Select') ? ($('postCategory1Select').value.trim() || '미분류') : '미분류';
  const c2Val = $('postCategory2Select') ? ($('postCategory2Select').value.trim() || '미분류') : '미분류';
  const statusVal = $('postStatusSelect') ? $('postStatusSelect').value : '구상중';

  const payload = {
    ID: currentPostId,
    id: currentPostId,
    순서: currentPostOrder !== undefined ? currentPostOrder : "",
    status: statusVal,
    important: currentPostImportant,
    hidden: currentPostHidden,
    category1: c1Val,
    category2: c2Val,
    category: c1Val,
    title: titleVal,
    startDate: $('postStartDate').value.trim(),
    endDate: $('postEndDate').value.trim(),
    summary: $('postSummary').value.trim(),
    outline: $('essayOutline').value,
    completed: $('completedText').value,
    newDraft: $('newDraftText').value,
    intent: $('draftIntent').value,
    promptReq: $('promptReqText').value,
    aiRefined: $('aiRefinedText').value,
    snippets: $('savedSnippets').value
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));

  const cacheIdx = postListCache.findIndex(function(p) { return (p.ID || p.id) === currentPostId; });
  if (cacheIdx !== -1) {
    postListCache[cacheIdx] = Object.assign({}, postListCache[cacheIdx], {
      제목: titleVal,
      title: titleVal,
      상황: statusVal,
      status: statusVal,
      분류1: c1Val,
      category1: c1Val,
      분류2: c2Val,
      category2: c2Val,
      중요: currentPostImportant,
      important: currentPostImportant,
      숨김: currentPostHidden,
      hidden: currentPostHidden,
      작성시작일: payload.startDate,
      startDate: payload.startDate,
      작성완료일: payload.endDate,
      endDate: payload.endDate,
      요약: payload.summary,
      summary: payload.summary,
      글의구성: payload.outline,
      완성글: payload.completed,
      신규글: payload.newDraft,
      글의의도: payload.intent,
      요청내용: payload.promptReq,
      AI수정글: payload.aiRefined,
      보관글: payload.snippets
    });
    localStorage.setItem(POSTS_CACHE_KEY, JSON.stringify(postListCache));
    if (typeof pushPostListHistory === 'function') pushPostListHistory();
    if (typeof populateCategoryFilters === 'function') populateCategoryFilters();
    populateMetaCategoryDropdowns(c1Val, c2Val);
    renderPostList();
  }

  SECTION_CONFIGS.forEach(function(cfg) {
    const el = $(cfg.id);
    if (el && fieldState[cfg.key]) {
      fieldState[cfg.key].currentSaved = el.value;
    }
  });
  metaSavedSnapshot = getMetaSnapshot();
  updateAllFieldToolbarButtons();
  updateMetaToolbarButtons();

  isDirty = false;
  updateHeaderActionButtons();

  if (typeof syncToSheet === 'function') {
    syncToSheet(payload, mode);
  } else {
    showMacAlert('저장 완료', '로컬 저장소에 저장되었습니다.');
  }
}

// 6-1. 헤더 '수정 취소' 버튼: 현재 글의 수정 내역을 최근 저장 상태로 일괄 복원
function cancelCurrentWork() {
  if (!isDirty) return;

  confirmExitWithoutSaving(function() {
    if (typeof closeAllSpellcheckModes === 'function') closeAllSpellcheckModes();
    if (isDraftPostId(currentPostId)) {
      cleanupTemporaryDraftPosts(currentPostId);
      const draftIdx = postListCache.findIndex(function(p) { return (p.ID || p.id) === currentPostId; });
      if (draftIdx !== -1) {
        postListCache.splice(draftIdx, 1);
        postListCache.forEach(function(p, idx) {
          p.순서 = idx + 1;
        });
        localStorage.setItem(POSTS_CACHE_KEY, JSON.stringify(postListCache));
      }

      if (previousPostBackup) {
        const restoreTarget = previousPostBackup;
        previousPostBackup = null;
        selectPost(restoreTarget);
      } else if (postListCache.length > 0) {
        selectPost(postListCache[0]);
      } else {
        startNewPostSetup();
      }
      return;
    }

    if (metaSavedSnapshot) {
      metaHistory.push(metaSavedSnapshot);
      applyMetaSnapshot(metaSavedSnapshot);
      updateMetaToolbarButtons();
    }

    SECTION_CONFIGS.forEach(function(cfg) {
      const el = $(cfg.id);
      if (el && fieldState[cfg.key]) {
        const targetVal = fieldState[cfg.key].currentSaved;
        if (el.value !== targetVal) {
          fieldState[cfg.key].history.push(targetVal);
          el.value = targetVal;
          autoResizeTextarea(el, cfg.minH);
          updateStat(cfg.key, targetVal);
        }
      }
    });

    updateAllFieldToolbarButtons();
    isDirty = false;
    updateHeaderActionButtons();
  });
}

// 7. 복사 (AI 실행 requestAiRefine은 api.js에서 담당)
function copyContent(elementId, btn) {
  const el = $(elementId);
  if (!el) return;
  const text = el.value;
  if (!text) return showMacAlert('알림', '복사할 내용이 없습니다.');

  const onCopied = function() {
    if (btn) {
      const orig = btn.innerText;
      btn.innerText = '✓ 복사됨';
      btn.style.color = '#16a34a';
      btn.style.borderColor = '#86efac';
      setTimeout(function() {
        btn.innerText = orig;
        btn.style.color = '';
        btn.style.borderColor = '';
      }, 1500);
    }
  };

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(onCopied).catch(function() {
      el.select();
      document.execCommand('copy');
      onCopied();
    });
  } else {
    el.select();
    document.execCommand('copy');
    onCopied();
  }
}

// 8. 앱 초기화 및 이벤트 바인딩
document.addEventListener('DOMContentLoaded', function() {
  buildEditorSections();
  initSpellcheckToggle();

  // 한글 IME 조합 상태 추적 및 조합 완료 직후 높이 일괄 반영
  document.addEventListener('compositionstart', function() {
    isImeComposing = true;
  }, true);

  document.addEventListener('compositionend', function(e) {
    isImeComposing = false;
    const target = e.target;
    if (!target) return;
    if (target.id === 'postSummary') {
      autoResizeTextarea(target, 36);
      return;
    }
    const cfg = SECTION_CONFIGS.find(function(c) { return c.id === target.id; });
    if (cfg) {
      autoResizeTextarea(target, cfg.minH);
    }
  }, true);

  document.addEventListener('focusout', function() {
    isImeComposing = false;
  }, true);

  window.addEventListener('blur', function() {
    isImeComposing = false;
  });

  if (typeof initApiKeyManager === 'function') {
    initApiKeyManager();
  }

  initBOMVersionDisplay();

  if (typeof loadCachedPosts === 'function') {
    loadCachedPosts();
  }
  if (typeof fetchSheetPosts === 'function') {
    fetchSheetPosts();
  }

  const toggleAllBtn = $('btn-toggle-all');
  if (toggleAllBtn) {
    toggleAllBtn.onclick = toggleAllSections;
  }

  const closeBtn = $('btn-header-close');
  if (closeBtn) {
    closeBtn.onclick = function() {
      if (isDirty) {
        confirmExitWithoutSaving(function() {
          window.close();
        });
      } else {
        window.close();
      }
    };
  }

  const saveStayBtn = $('btn-save-stay');
  if (saveStayBtn) {
    saveStayBtn.onclick = function() { saveWork('stay'); };
  }

  const cancelWorkBtn = $('btn-cancel-work');
  if (cancelWorkBtn) {
    cancelWorkBtn.onclick = cancelCurrentWork;
  }

  const newPostBtn = $('btn-new-post');
  if (newPostBtn) {
    newPostBtn.onclick = enterNewPostMode;
  }

  const metaApplyBtn = $('btn-meta-apply');
  if (metaApplyBtn) {
    metaApplyBtn.onclick = applyMetaChanges;
  }

  const metaDeleteBtn = $('btn-meta-delete');
  if (metaDeleteBtn) {
    metaDeleteBtn.onclick = deleteCurrentPost;
  }

  const metaStarBtn = $('btnMetaStar');
  if (metaStarBtn) {
    metaStarBtn.onclick = toggleMetaImportant;
  }

  const metaHiddenBtn = $('btnMetaHidden');
  if (metaHiddenBtn) {
    metaHiddenBtn.onclick = toggleMetaHidden;
  }

  const titleInput = $('essayTitleInput');
  if (titleInput) {
    titleInput.addEventListener('input', pushMetaHistory);
  }

  const statusSelect = $('postStatusSelect');
  if (statusSelect) {
    statusSelect.addEventListener('change', function() {
      currentPostStatus = statusSelect.value;
      pushMetaHistory();
    });
  }

  const c1Input = $('postCategory1Select');
  if (c1Input) {
    c1Input.addEventListener('input', function() {
      updateMetaCategory2Options();
      pushMetaHistory();
    });
    c1Input.addEventListener('change', function() {
      updateMetaCategory2Options();
      pushMetaHistory();
    });
  }

  const c2Input = $('postCategory2Select');
  if (c2Input) {
    c2Input.addEventListener('input', pushMetaHistory);
    c2Input.addEventListener('change', pushMetaHistory);
  }

  const startDateInput = $('postStartDate');
  if (startDateInput) {
    startDateInput.addEventListener('input', pushMetaHistory);
  }

  const endDateInput = $('postEndDate');
  if (endDateInput) {
    endDateInput.addEventListener('input', pushMetaHistory);
  }

  const summaryInput = $('postSummary');
  if (summaryInput) {
    summaryInput.addEventListener('input', function(e) {
      const composingNow = isImeComposing || Boolean(e && (e.isComposing || e.inputType === 'insertCompositionText'));
      if (!composingNow) {
        autoResizeTextarea(summaryInput, 36);
      }
      pushMetaHistory();
    });
  }

  const statusFilter = $('statusFilter');
  if (statusFilter) {
    statusFilter.onchange = function() { renderPostList(); };
  }

  const cat1Filter = $('category1Filter');
  if (cat1Filter) {
    cat1Filter.onchange = function() {
      updateCategory2Options('전체');
      renderPostList();
    };
  }

  const cat2Filter = $('category2Filter');
  if (cat2Filter) {
    cat2Filter.onchange = function() { renderPostList(); };
  }

  const btnImp = $('btnFilterImportant');
  if (btnImp) {
    btnImp.onclick = function() {
      filterOnlyImportant = !filterOnlyImportant;
      btnImp.classList.toggle('active-star', filterOnlyImportant);
      renderPostList();
    };
  }

  const btnHid = $('btnFilterHidden');
  if (btnHid) {
    btnHid.onclick = function() {
      filterOnlyHidden = !filterOnlyHidden;
      btnHid.classList.toggle('active-hidden', filterOnlyHidden);
      renderPostList();
    };
  }

  const arrowPostList = $('arrow_postList');
  if (arrowPostList) {
    arrowPostList.onclick = function() { toggleSection('postList'); };
  }
  const titlePostList = $('title_postList');
  if (titlePostList) {
    titlePostList.onclick = function() { toggleFocusView('postList'); };
  }

  const arrowMeta = $('arrow_meta');
  if (arrowMeta) {
    arrowMeta.onclick = function() { toggleSection('meta'); };
  }
  const titleMeta = $('title_meta');
  if (titleMeta) {
    titleMeta.onclick = function() { toggleFocusView('meta'); };
  }

  const arrowApi = $('arrow_api');
  if (arrowApi) {
    arrowApi.onclick = function() { toggleSection('api'); };
  }
  const titleApi = $('title_api');
  if (titleApi) {
    titleApi.onclick = function() { toggleFocusView('api'); };
  }

  document.addEventListener('click', function(e) {
    const popover = $('versionPopover');
    const tag = document.querySelector('.version-tag');
    if (popover && popover.classList.contains('show')) {
      if (!popover.contains(e.target) && (!tag || !tag.contains(e.target))) {
        popover.classList.remove('show');
      }
    }
  });

  // 초기 기본 접힘 상태: 예비 문단 보관(snippets), API 키 설정(api)
  executeToggleSection('snippets');
  executeToggleSection('api');

  initFieldStates();
  initMetaHistory();
  updateAllStats();
  resizeAllTextareas();
  updateHeaderActionButtons();
});

window.addEventListener('resize', function() {
  resizeAllTextareas(true);
});
