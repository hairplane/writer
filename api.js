/* ==========================================================================
- api.js (v1.3): core.css의 .api-del-btn 기본 숨김(display: none) 속성으로 인해 저장 완료 후 '키 삭제' 버튼이 사라지던 버그 수정(api-save-btn api-del-btn 병행 및 inline-flex 명시) 및 최신 BOM 동기화
[BOM] index(v7.02) / core.js(v1.2) / sheet.js(v7.00) / api.js(v1.3) / app.js(v7.02) / core.css(v1.2) / style.css(v7.06)
========================================================================== */

window._V_API = "v1.3";

const API_KEY_STORAGE_KEY = "WRITER_STUDIO_GEMINI_API_KEY";
const GEMINI_KEY_ISSUE_URL = "https://aistudio.google.com/app/apikey";
const GEMINI_MODEL = "gemini-2.5-flash";

function getStoredApiKey() {
  return (localStorage.getItem(API_KEY_STORAGE_KEY) || "").trim();
}

// 1. API 키 설정 상태 UI 동기화
function checkApiKeyStatus() {
  const savedKey = getStoredApiKey();
  const badge = $('apiStatusBadge');
  const input = $('apiKeyInput');
  const btn = $('apiActionBtn');
  if (!badge || !input || !btn) return;

  if (savedKey) {
    badge.innerText = "🔒 API 키 설정 완료";
    badge.style.color = "#15803d";
    badge.style.background = "#dcfce7";
    badge.style.borderColor = "#86efac";

    input.value = "••••••••••••••••••••";
    input.disabled = true;

    btn.innerText = "키 삭제";
    btn.className = "api-save-btn api-del-btn";
    btn.style.display = "inline-flex";
    btn.title = "저장된 API 키 삭제";
  } else {
    badge.innerText = "⚠️ 키 미설정 상태";
    badge.style.color = "#d97706";
    badge.style.background = "#fef3c7";
    badge.style.borderColor = "#fde68a";

    input.disabled = false;
    if (input.value === "••••••••••••••••••••") {
      input.value = "";
    }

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

// 4. Gemini AI 실행 요청
async function requestAiRefine() {
  const apiKey = getStoredApiKey();
  if (!apiKey) {
    showMacAlert("API 키 필요", "먼저 'API 키 설정' 창에서 개인 Gemini API 키를 저장해주세요.");
    return;
  }

  const promptReq = $('promptReqText') ? $('promptReqText').value.trim() : "";
  const intent = $('draftIntent') ? $('draftIntent').value.trim() : "";
  const completed = $('completedText') ? $('completedText').value.trim() : "";
  const newDraft = $('newDraftText') ? $('newDraftText').value.trim() : "";
  const aiResultEl = $('aiRefinedText');

  if (!promptReq && !intent && !newDraft && !completed) {
    showMacAlert("입력 필요", "AI에게 전달할 요청 내용이나 글 본문을 입력해주세요.");
    return;
  }

  const parts = [];
  if (completed) parts.push("[완성 본문]\n" + completed);
  if (newDraft) parts.push("[추가 단락]\n" + newDraft);
  if (intent) parts.push("[작성할 내용]\n" + intent);
  if (promptReq) parts.push("[요청 사항]\n" + promptReq);
  const fullPrompt = parts.join("\n\n---\n\n");

  const aiBtn = document.querySelector('.btn-ai-req');
  const origBtnText = aiBtn ? aiBtn.innerText : "✨ AI 실행";
  if (aiBtn) {
    aiBtn.disabled = true;
    aiBtn.innerText = "⏳ 생성 중...";
  }

  try {
    const endpoint = "https://generativelanguage.googleapis.com/v1beta/models/" + GEMINI_MODEL + ":generateContent?key=" + encodeURIComponent(apiKey);
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: fullPrompt }] }]
      })
    });

    const data = await response.json();
    if (!response.ok) {
      const errMsg = (data && data.error && data.error.message) ? data.error.message : ("HTTP " + response.status);
      throw new Error(errMsg);
    }

    const resultText = data &&
      data.candidates &&
      data.candidates[0] &&
      data.candidates[0].content &&
      data.candidates[0].content.parts &&
      data.candidates[0].content.parts[0] &&
      data.candidates[0].content.parts[0].text
      ? data.candidates[0].content.parts[0].text.trim()
      : "";

    if (!resultText) {
      throw new Error("AI 응답에서 텍스트를 추출하지 못했습니다.");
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
