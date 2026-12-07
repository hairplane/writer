/* ==========================================================================
- api.js (v1.4): 참고 자료 6개 창([제목]·[요약]·[글의 흐름 구상]·[완성 본문]·[추가 단락]·[작성할 내용]) 자동 조립 및 systemInstruction 기반 선택적 참고·순수 결과 출력 적용, Prompt 미입력 방어 및 결과 수신 시 'AI 결과' 창 자동 펼침 처리, 최신 BOM 동기화
[BOM] index(v7.02) / core.js(v1.2) / sheet.js(v7.00) / api.js(v1.4) / app.js(v7.02) / core.css(v1.2) / style.css(v7.06)
========================================================================== */

window._V_API = "v1.4";

const API_KEY_STORAGE_KEY = "WRITER_STUDIO_GEMINI_API_KEY";
const GEMINI_KEY_ISSUE_URL = "https://aistudio.google.com/app/apikey";
const GEMINI_MODEL = "gemini-2.5-flash";

const AI_SYSTEM_INSTRUCTION = [
  "당신은 한국어 에세이·보고서 집필을 돕는 전문 편집자이자 글쓰기 파트너입니다.",
  "사용자 메시지에는 현재 작업 중인 글의 [참고 자료]와 실행해야 할 [Prompt] 지시가 함께 제공됩니다.",
  "1. 반드시 [Prompt]에서 지시하거나 언급한 창(항목)을 중심으로 작업하고, 지시와 무관한 다른 참고 자료는 무시하세요.",
  "2. '알겠습니다', '요청하신 내용입니다' 같은 인사말, 서론, 부연 설명은 절대 붙이지 마세요.",
  "3. [Prompt]에서 별도로 요청하지 않는 한 마크다운 기호(**, ##, ``` 등)를 쓰지 말고, 바로 복사해 붙여넣을 수 있는 순수 결과 텍스트만 출력하세요."
].join("\n");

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

// 4. Gemini AI 실행 요청 (6개 참고 자료 + Prompt 지시)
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
    const endpoint = "[https://generativelanguage.googleapis.com/v1beta/models/](https://generativelanguage.googleapis.com/v1beta/models/)" + GEMINI_MODEL + ":generateContent?key=" + encodeURIComponent(apiKey);
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: AI_SYSTEM_INSTRUCTION }]
        },
        contents: [
          {
            role: "user",
            parts: [{ text: userMessage }]
          }
        ]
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
