/* ==========================================================================
- api.js (v8.01): callGeminiGenerateContent options 지원 및 공용 모델 폴백 호출 헬퍼(runGeminiRequest) 추가
[BOM] index.html(v8.05) / core.js(v8.00) / sheet.js(v8.00) / api.js(v8.01) / spellcheck.js(v1.00) / app.js(v8.03) / core.css(v8.00) / style.css(v8.04) / mouse_edit.js(v8.00)
========================================================================== */

window._V_API = "v8.01";

const API_KEY_STORAGE_KEY = "WRITER_STUDIO_GEMINI_API_KEY";
const API_MODEL_STORAGE_KEY = "WRITER_STUDIO_GEMINI_MODEL";
const API_MODEL_TIER_CACHE_KEY = "WRITER_STUDIO_GEMINI_MODEL_TIERS";
const GEMINI_KEY_ISSUE_URL = "https://" + "aistudio.google.com/app/apikey";
const GEMINI_API_HOST = "generativelanguage.googleapis.com";
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

let cachedAvailableModels = [];

const AI_SYSTEM_INSTRUCTION = [
  "당신은 한국어 에세이·보고서 집필을 돕는 전문 편집자이자 글쓰기 파트너입니다.",
  "사용자 메시지에는 현재 작업 중인 글의 [참고 자료]와 실행해야 할 [Prompt] 지시가 함께 제공됩니다.",
  "1. 반드시 [Prompt]에서 지시하거나 언급한 창(항목)을 중심으로 작업하고, 지시와 무관한 다른 참고 자료는 무시하세요.",
  "2. '알겠습니다', '요청하신 내용입니다' 같은 인사말, 서론, 부연 설명은 절대 붙이지 마세요.",
  "3. [Prompt]에서 별도로 요청하지 않는 한 마크다운 기호(**, ##, ``` 등)를 쓰지 말고, 바로 복사해 붙여넣을 수 있는 순수 결과 텍스트만 출력하세요."
].join("\n");

// 0-0. API 키 매니저 초기화 (app.js DOMContentLoaded에서 호출)
function initApiKeyManager() {
  const input = $('apiKeyInput');
  if (input && !input.dataset.bound) {
    input.dataset.bound = "1";
    input.setAttribute("autocomplete", "off");
    input.addEventListener('input', checkKeyInputState);
  }

  const btn = $('apiActionBtn');
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = "1";
    btn.addEventListener('click', handleApiActionClick);
  }

  checkApiKeyStatus();
}

function getStoredApiKey() {
  return (localStorage.getItem(API_KEY_STORAGE_KEY) || "").trim();
}

function getSelectedGeminiModel() {
  return (localStorage.getItem(API_MODEL_STORAGE_KEY) || DEFAULT_GEMINI_MODEL).trim();
}

function setSelectedGeminiModel(modelId) {
  if (!modelId) return;
  localStorage.setItem(API_MODEL_STORAGE_KEY, modelId);
  const sel = $('apiModelSelect');
  if (sel) sel.value = modelId;
}

// 학습된 모델 등급 캐시 읽기/저장 ("free" | "paid")
function getLearnedModelTiers() {
  try {
    const raw = localStorage.getItem(API_MODEL_TIER_CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

function getEffectiveModelTier(modelId) {
  const learned = getLearnedModelTiers();
  if (learned[modelId] === "free" || learned[modelId] === "paid") {
    return learned[modelId];
  }
  // 초기 분류: flash-lite 계열은 무료 등급 권장, 나머지 상위·일반 모델은 유료/제한으로 분류
  return /flash-lite/i.test(modelId) ? "free" : "paid";
}

function recordModelTierResult(modelId, tier) {
  if (!modelId || (tier !== "free" && tier !== "paid")) return;
  const learned = getLearnedModelTiers();
  if (learned[modelId] === tier) return;

  learned[modelId] = tier;
  try {
    localStorage.setItem(API_MODEL_TIER_CACHE_KEY, JSON.stringify(learned));
  } catch (e) {
    console.warn("[api.js] 모델 등급 학습 저장 실패:", e);
  }

  if (cachedAvailableModels.length > 0) {
    renderGeminiModelOptions();
  }
}

function getModelSortRank(modelId) {
  if (/flash-lite/i.test(modelId)) return 1;
  if (/flash/i.test(modelId)) return 2;
  return 3;
}

// 드롭다운에 무료 권장 / 유료·제한 그룹 렌더링
function renderGeminiModelOptions() {
  const sel = $('apiModelSelect');
  if (!sel) return;

  const currentSaved = getSelectedGeminiModel();
  sel.innerHTML = "";

  if (!Array.isArray(cachedAvailableModels) || cachedAvailableModels.length === 0) {
    const opt = document.createElement("option");
    opt.value = currentSaved;
    opt.innerText = currentSaved;
    sel.appendChild(opt);
    return;
  }

  const freeModels = [];
  const paidModels = [];

  cachedAvailableModels.forEach(function(item) {
    if (getEffectiveModelTier(item.id) === "free") {
      freeModels.push(item);
    } else {
      paidModels.push(item);
    }
  });

  if (freeModels.length > 0) {
    const freeGroup = document.createElement("optgroup");
    freeGroup.label = "✅ 무료 등급 권장 / 사용 가능";
    freeModels.forEach(function(item) {
      const opt = document.createElement("option");
      opt.value = item.id;
      opt.innerText = item.label;
      freeGroup.appendChild(opt);
    });
    sel.appendChild(freeGroup);
  }

  if (paidModels.length > 0) {
    const paidGroup = document.createElement("optgroup");
    paidGroup.label = "💳 유료 전용 / 무료 제한";
    paidModels.forEach(function(item) {
      const opt = document.createElement("option");
      opt.value = item.id;
      opt.innerText = item.label + " [유료/제한]";
      paidGroup.appendChild(opt);
    });
    sel.appendChild(paidGroup);
  }

  const exists = cachedAvailableModels.some(function(item) { return item.id === currentSaved; });
  if (exists) {
    sel.value = currentSaved;
  } else {
    const best = pickBestFallbackModel(cachedAvailableModels, "") || cachedAvailableModels[0].id;
    setSelectedGeminiModel(best);
  }
}

// 모델 선택 드롭다운 및 새로고침 버튼 이벤트 1회 바인딩
function bindApiModelEvents() {
  const sel = $('apiModelSelect');
  if (sel && !sel.dataset.bound) {
    sel.dataset.bound = "1";
    sel.onchange = function() {
      setSelectedGeminiModel(this.value);
    };
  }

  const refreshBtn = $('apiModelRefreshBtn');
  if (refreshBtn && !refreshBtn.dataset.bound) {
    refreshBtn.dataset.bound = "1";
    refreshBtn.onclick = function() {
      fetchAvailableGeminiModels(true);
    };
  }
}

// 사용 가능한 모델 중 가장 적합한 무료 권장 / flash-lite 모델 추천
function pickBestFallbackModel(models, excludeModelId) {
  if (!Array.isArray(models) || models.length === 0) {
    return excludeModelId !== DEFAULT_GEMINI_MODEL ? DEFAULT_GEMINI_MODEL : null;
  }

  const candidates = models.filter(function(m) { return m.id !== excludeModelId; });
  if (candidates.length === 0) return null;

  const freeCandidates = candidates.filter(function(m) {
    return getEffectiveModelTier(m.id) === "free";
  });
  const pool = freeCandidates.length > 0 ? freeCandidates : candidates;

  const exactDefault = pool.find(function(m) { return m.id === DEFAULT_GEMINI_MODEL; });
  if (exactDefault) return exactDefault.id;

  const flashLite = pool.find(function(m) { return /flash-lite/i.test(m.id); });
  if (flashLite) return flashLite.id;

  const flash = pool.find(function(m) { return /flash/i.test(m.id); });
  if (flash) return flash.id;

  return pool[0].id;
}

// 0. 내 API 키로 사용 가능한 최신 Gemini 모델 목록 실시간 조회 (🔄 버튼 수동 클릭 또는 AI 폴백 시에만 실행)
async function fetchAvailableGeminiModels(showFeedback) {
  const apiKey = getStoredApiKey();
  const sel = $('apiModelSelect');
  const refreshBtn = $('apiModelRefreshBtn');
  if (!apiKey || !sel) return [];

  if (refreshBtn) {
    refreshBtn.disabled = true;
    refreshBtn.innerText = "⏳";
  }

  try {
    const listUrl = "https://" + GEMINI_API_HOST + "/v1beta/models?key=" + encodeURIComponent(apiKey);
    const res = await fetch(listUrl);
    const data = await res.json();
    if (!res.ok) {
      throw new Error((data && data.error && data.error.message) ? data.error.message : ("HTTP " + res.status));
    }

    const rawModels = Array.isArray(data.models) ? data.models : [];
    const filtered = rawModels
      .filter(function(m) {
        const methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
        const id = (m.name || "").replace(/^models\//, "");
        return methods.includes("generateContent") &&
          /^gemini-/i.test(id) &&
          !/(embedding|tts|image|audio|aqa|robotics|computer-use|customtools|transcribe|omni)/i.test(id);
      })
      .map(function(m) {
        const id = (m.name || "").replace(/^models\//, "");
        return {
          id: id,
          label: m.displayName ? (m.displayName + " (" + id + ")") : id
        };
      })
      .sort(function(a, b) {
        const rankDiff = getModelSortRank(a.id) - getModelSortRank(b.id);
        if (rankDiff !== 0) return rankDiff;
        return b.id.localeCompare(a.id);
      });

    cachedAvailableModels = filtered;
    renderGeminiModelOptions();

    if (showFeedback) {
      const freeCount = filtered.filter(function(m) { return getEffectiveModelTier(m.id) === "free"; }).length;
      const paidCount = filtered.length - freeCount;
      showMacAlert(
        "모델 목록 갱신",
        "총 " + filtered.length + "개 모델을 불러왔습니다.\n(무료 권장: " + freeCount + "개 / 유료·제한: " + paidCount + "개)"
      );
    }
    return filtered;
  } catch (err) {
    console.warn("[api.js] 모델 목록 조회 실패:", err);
    if (sel.options.length === 0) {
      renderGeminiModelOptions();
    }
    if (showFeedback) {
      showMacAlert("조회 실패", "모델 목록을 불러오지 못했습니다.\n" + (err.message || err));
    }
    return [];
  } finally {
    if (refreshBtn) {
      refreshBtn.disabled = false;
      refreshBtn.innerText = "🔄";
    }
  }
}

// 1. API 키 설정 상태 UI 동기화 (초기 로드 시 자동 네트워크 조회·대량 select 갱신 완전 중단)
function checkApiKeyStatus() {
  bindApiModelEvents();

  const savedKey = getStoredApiKey();
  const badge = $('apiStatusBadge');
  const input = $('apiKeyInput');
  const btn = $('apiActionBtn');
  const modelRow = $('apiModelRow');
  if (!badge || !input || !btn) return;

  // 비밀번호 input 대신 표시할 읽기 전용 안내 라벨 확보
  let savedMask = $('apiKeySavedMask');
  if (!savedMask && input.parentNode) {
    savedMask = document.createElement("span");
    savedMask.id = "apiKeySavedMask";
    savedMask.style.flex = "1";
    savedMask.style.fontSize = "0.78rem";
    savedMask.style.color = "#475569";
    savedMask.style.background = "#f8fafc";
    savedMask.style.border = "1px solid #cbd5e1";
    savedMask.style.borderRadius = "4px";
    savedMask.style.padding = "4px 8px";
    savedMask.style.display = "none";
    savedMask.style.alignItems = "center";
    savedMask.innerText = "••••••••••••••••••••";
    input.parentNode.insertBefore(savedMask, input);
  }

  if (savedKey) {
    badge.innerText = "🔒 API 키 설정 완료";
    badge.style.color = "#15803d";
    badge.style.background = "#dcfce7";
    badge.style.borderColor = "#86efac";

    // 모바일 크롬 비밀번호 Autofill/IME 간섭 방지를 위해 input 값을 비우고 숨김 처리
    input.value = "";
    input.disabled = false;
    input.style.display = "none";
    if (savedMask) {
      savedMask.style.display = "flex";
    }

    btn.innerText = "키 삭제";
    btn.className = "api-save-btn api-del-btn";
    btn.style.display = "inline-flex";
    btn.title = "저장된 API 키 삭제";

    if (modelRow) {
      modelRow.style.display = "flex";
      // 초기 로드 시 네트워크 조회 없이 저장된 모델 1개만 정적 표시 (전체 목록은 🔄 클릭 시 조회)
      if (cachedAvailableModels.length === 0) {
        renderGeminiModelOptions();
      }
    }
  } else {
    badge.innerText = "⚠️ 키 미설정 상태";
    badge.style.color = "#d97706";
    badge.style.background = "#fef3c7";
    badge.style.borderColor = "#fde68a";

    if (savedMask) {
      savedMask.style.display = "none";
    }
    input.style.display = "";
    input.disabled = false;
    input.value = "";

    if (modelRow) {
      modelRow.style.display = "none";
    }
    cachedAvailableModels = [];

    checkKeyInputState();
  }
}

// 2. 입력창 내용 유무에 따라 버튼 라벨 자동 전환 ('🔑 키 발급받기' <-> '키 저장')
function checkKeyInputState() {
  if (getStoredApiKey()) return;

  const input = $('apiKeyInput');
  const btn = $('apiActionBtn');
  if (!input || !btn) return;

  btn.style.display = "inline-flex";
  if (input.value.trim().length > 0) {
    btn.innerText = "키 저장";
    btn.className = "api-save-btn";
    btn.title = "입력한 개인 API 키를 브라우저에 저장";
  } else {
    btn.innerText = "🔑 키 발급받기";
    btn.className = "api-save-btn";
    btn.title = "Google AI Studio에서 Gemini API 키 발급받기";
  }
}

// 3. 단일 순환 버튼 클릭 핸들러
function handleApiActionClick() {
  const savedKey = getStoredApiKey();

  // 상태 3: 설정 완료 -> '키 삭제' 확인 모달
  if (savedKey) {
    showMacConfirm(
      "🗑️ API 키 삭제",
      "저장된 개인 Gemini API 키를 삭제하시겠습니까?\n삭제 후에는 다시 키를 입력해야 AI 기능을 사용할 수 있습니다.",
      function() {
        localStorage.removeItem(API_KEY_STORAGE_KEY);
        const input = $('apiKeyInput');
        if (input) {
          input.value = "";
          input.disabled = false;
        }
        checkApiKeyStatus();
      },
      null,
      "삭제",
      true,
      "취소"
    );
    return;
  }

  const input = $('apiKeyInput');
  const rawVal = input ? input.value.trim() : "";

  // 상태 1: 입력창 비어 있음 -> '🔑 키 발급받기'
  if (!rawVal) {
    window.open(GEMINI_KEY_ISSUE_URL, "_blank", "noopener,noreferrer");
    return;
  }

  // 상태 2: 키 입력 중 -> '키 저장'
  localStorage.setItem(API_KEY_STORAGE_KEY, rawVal);
  checkApiKeyStatus();
  showMacAlert("저장 완료", "개인 Gemini API 키가 안전하게 저장되었습니다.");
}

// 4-0. 단일 모델 호출 내부 헬퍼 (커스텀 systemInstruction·generationConfig 지원)
async function callGeminiGenerateContent(apiKey, modelId, userMessage, options) {
  const opts = options || {};
  const sysInst = opts.systemInstruction !== undefined ? opts.systemInstruction : AI_SYSTEM_INSTRUCTION;

  const payload = {
    contents: [
      {
        role: "user",
        parts: [{ text: userMessage }]
      }
    ]
  };
  if (sysInst) {
    payload.systemInstruction = {
      parts: [{ text: sysInst }]
    };
  }
  if (opts.generationConfig && typeof opts.generationConfig === "object") {
    payload.generationConfig = opts.generationConfig;
  }

  const endpoint = "https://" + GEMINI_API_HOST + "/v1beta/models/" + encodeURIComponent(modelId) + ":generateContent?key=" + encodeURIComponent(apiKey);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  const data = await response.json();
  if (!response.ok) {
    const errMsg = (data && data.error && data.error.message) ? data.error.message : ("HTTP " + response.status);
    const err = new Error(errMsg);
    err.status = response.status;
    throw err;
  }

  const parts = data &&
    data.candidates &&
    data.candidates[0] &&
    data.candidates[0].content &&
    Array.isArray(data.candidates[0].content.parts)
    ? data.candidates[0].content.parts
    : [];

  const resultText = parts
    .map(function(p) { return (p && typeof p.text === "string") ? p.text : ""; })
    .join("")
    .trim();

  if (!resultText) {
    throw new Error("AI 응답에서 텍스트를 추출하지 못했습니다.");
  }

  return resultText;
}

// 4-0-1. 공용 Gemini 요청 실행기 (선택 모델 호출 → JSON 모드 미지원 시 완화 재시도 → 무료/폴백 자동 전환)
async function runGeminiRequest(userMessage, options) {
  const apiKey = getStoredApiKey();
  if (!apiKey) {
    throw new Error("먼저 'API 키 설정' 창에서 개인 Gemini API 키를 저장해주세요.");
  }

  const activeModel = getSelectedGeminiModel();
  const opts = options || {};

  const invokeWithJsonFallback = async function(modelId) {
    try {
      return await callGeminiGenerateContent(apiKey, modelId, userMessage, opts);
    } catch (err) {
      const hasJsonMime = Boolean(opts.generationConfig && opts.generationConfig.responseMimeType);
      if (hasJsonMime && err.status === 400 && /json|responseMimeType|mime/i.test(String(err.message || ""))) {
        const relaxedGenConfig = Object.assign({}, opts.generationConfig);
        delete relaxedGenConfig.responseMimeType;
        const relaxedOpts = Object.assign({}, opts, { generationConfig: relaxedGenConfig });
        return await callGeminiGenerateContent(apiKey, modelId, userMessage, relaxedOpts);
      }
      throw err;
    }
  };

  try {
    const resultText = await invokeWithJsonFallback(activeModel);
    // 호출 성공 시 해당 모델을 '무료 권장 / 사용 가능' 그룹으로 자동 학습
    recordModelTierResult(activeModel, "free");
    return resultText;
  } catch (firstErr) {
    const msg = String(firstErr.message || "");
    const isQuotaOrPaid = firstErr.status === 429 ||
      firstErr.status === 403 ||
      /quota|limit|exceeded|billing|permission/i.test(msg);

    if (isQuotaOrPaid) {
      // 무료 등급 할당량 제한 오류 시 '유료 전용 / 무료 제한' 그룹으로 자동 학습
      recordModelTierResult(activeModel, "paid");
    }

    const canFallback = isQuotaOrPaid ||
      firstErr.status === 404 ||
      firstErr.status === 400 ||
      /not found|no longer available|deprecated|not supported/i.test(msg);

    if (!canFallback) throw firstErr;

    // 사용 가능한 무료 권장 / flash-lite 모델로 자동 전환 재시도
    const models = cachedAvailableModels.length > 0
      ? cachedAvailableModels
      : await fetchAvailableGeminiModels(false);
    const fallbackModel = pickBestFallbackModel(models, activeModel);
    if (!fallbackModel || fallbackModel === activeModel) throw firstErr;

    const resultText = await invokeWithJsonFallback(fallbackModel);
    recordModelTierResult(fallbackModel, "free");
    setSelectedGeminiModel(fallbackModel);

    const badge = $('apiStatusBadge');
    if (badge) {
      badge.innerText = "🔄 " + fallbackModel + " 자동 전환됨";
      setTimeout(function() {
        if (getStoredApiKey()) {
          badge.innerText = "🔒 API 키 설정 완료";
        }
      }, 3500);
    }

    return resultText;
  }
}

// 4. Gemini AI 실행 요청 (6개 참고 자료 + Prompt 지시 + 실행 결과 자동 학습 및 폴백)
async function requestAiRefine() {
  const apiKey = getStoredApiKey();
  if (!apiKey) {
    showMacAlert("API 키 필요", "먼저 'API 키 설정' 창에서 개인 Gemini API 키를 저장해주세요.");
    return;
  }

  const promptReq = $('promptReqText') ? $('promptReqText').value.trim() : "";
  if (!promptReq) {
    showMacAlert("Prompt 입력 필요", "'Prompt (to AI)' 창에 AI에게 지시할 작업 내용을 입력해주세요.");
    return;
  }

  const refFields = [
    { label: "제목", id: "essayTitleInput" },
    { label: "요약", id: "postSummary" },
    { label: "글의 흐름 구상", id: "essayOutline" },
    { label: "완성 본문", id: "completedText" },
    { label: "추가 단락", id: "newDraftText" },
    { label: "작성할 내용", id: "draftIntent" }
  ];

  const refParts = [];
  refFields.forEach(function(item) {
    const el = $(item.id);
    const val = el ? el.value.trim() : "";
    if (val) {
      refParts.push("[" + item.label + "]\n" + val);
    }
  });

  const userMessage = refParts.length > 0
    ? "[참고 자료]\n\n" + refParts.join("\n\n") + "\n\n---\n\n[Prompt]\n" + promptReq
    : "[Prompt]\n" + promptReq;

  const aiResultEl = $('aiRefinedText');
  const aiBtn = document.querySelector('.btn-ai-req');
  const origBtnText = aiBtn ? aiBtn.innerText : "✨ AI 실행";
  if (aiBtn) {
    aiBtn.disabled = true;
    aiBtn.innerText = "⏳ 생성 중...";
  }

  try {
    const resultText = await runGeminiRequest(userMessage);

    // 'AI 결과' 창이 닫혀 있었다면 자동으로 펼침
    const aiBody = $('body_aiRefined');
    if (aiBody && aiBody.style.display === 'none' && typeof toggleSection === 'function') {
      toggleSection('aiRefined');
    }

    if (aiResultEl) {
      aiResultEl.value = resultText;
      if (typeof handleFieldInput === "function") {
        handleFieldInput("aiRefined");
      }
    }
  } catch (err) {
    console.error("[api.js] Gemini API 호출 오류:", err);
    showMacAlert("AI 실행 오류", "Gemini API 호출 중 문제가 발생했습니다.\n" + (err.message || err));
  } finally {
    if (aiBtn) {
      aiBtn.disabled = false;
      aiBtn.innerText = origBtnText;
    }
  }
}
