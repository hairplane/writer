/* ==========================================================================
- spellcheck.js (v1.00): 완성 본문·추가 단락 전용 브런치 스타일 AI 맞춤법 검사·정밀 치환·내 단어장 엔진 신설
[BOM] index.html(v8.05) / core.js(v8.00) / sheet.js(v8.00) / api.js(v8.01) / spellcheck.js(v1.00) / app.js(v8.03) / core.css(v8.00) / style.css(v8.04) / mouse_edit.js(v8.00)
========================================================================== */

(function (global) {
  "use strict";

  window._V_SPELLCHECK = "v1.00";

  const SPELLCHECK_ALLOWED_KEYS = ["completed", "newDraft"];
  const STORAGE_KEY_INCLUDE_AWKWARD = "WRITER_STUDIO_AI_SPELL_INCLUDE_AWKWARD";
  const STORAGE_KEY_USER_DICT = "WRITER_STUDIO_AI_SPELL_USER_DICT";

  const CATEGORY_LABELS = {
    typo: "오타",
    spelling: "맞춤법 오류",
    spacing: "띄어쓰기 오류",
    awkward: "어색한 표현"
  };

  const SPELLCHECK_SYSTEM_INSTRUCTION = [
    "당신은 한국어 에세이·산문 전문 맞춤법 교정자입니다.",
    "주어진 원문에서 오타(typo), 맞춤법 오류(spelling), 띄어쓰기 오류(spacing)만 엄격하게 찾아내세요.",
    "",
    "[절대 규칙]",
    "1. 원문의 문체, 어조, 말투, 표현 방식, 어순, 빈 줄, 줄바꿈은 절대로 바꾸지 마세요.",
    "2. 전체 문장을 재작성하지 말고, 실제 오류가 있는 최소 단위의 원문 조각(original)만 정확히 추출하세요.",
    "3. '어색한 표현(awkward)'은 문맥상 명백한 비문이거나 읽기에 매우 부자연스러운 경우에만 최소한으로 제안하세요. 개인적 문체나 자연스러운 문학적 표현은 지적하지 마세요.",
    "4. 사용자 메시지의 [제외 단어] 목록에 포함된 단어는 고유명사 또는 의도적 표기이므로 오류로 지적하지 마세요.",
    "5. original과 suggestion이 완전히 동일하거나 원문에 실제로 존재하지 않는 문자열은 포함하지 마세요.",
    "6. 각 항목마다 원문에서 위치를 정확히 찾을 수 있도록 original 바로 앞 5~15자(before)와 바로 뒤 5~15자(after)를 원문 그대로(공백·기호 포함) 복사해 넣으세요.",
    "7. 반드시 아래 JSON 형식만 출력하고 인사말, 설명, 마크다운 코드펜스를 붙이지 마세요.",
    "",
    '{"issues":[{"category":"typo|spelling|spacing|awkward","original":"원문 조각","suggestion":"수정안","reason":"짧고 명확한 이유 1문장","before":"앞 문맥","after":"뒤 문맥"}]}',
    "오류가 없으면 반드시 {\"issues\":[]} 만 출력하세요."
  ].join("\n");

  // 창별 독립 세션 상태 (completed, newDraft)
  const sessions = {};

  function isSupportedKey(key) {
    return SPELLCHECK_ALLOWED_KEYS.indexOf(key) !== -1;
  }

  function getSectionConfigByKey(key) {
    if (typeof SECTION_CONFIGS === "undefined" || !Array.isArray(SECTION_CONFIGS)) return null;
    return SECTION_CONFIGS.find(function (c) { return c.key === key; }) || null;
  }

  function getTextareaByKey(key) {
    const cfg = getSectionConfigByKey(key);
    return cfg ? $(cfg.id) : null;
  }

  function getOrCreateSession(key) {
    if (!sessions[key]) {
      sessions[key] = {
        key: key,
        active: false,
        isLoading: false,
        hasError: false,
        errorMessage: "",
        hadInitialIssues: false,
        issues: [],
        unmatched: [],
        activeIssueId: null,
        reasonExpanded: false
      };
    }
    return sessions[key];
  }

  // --------------------------------------------------------------------------
  // 1. localStorage 관리 (어색한 표현 포함 옵션 · 내 단어장)
  // --------------------------------------------------------------------------
  function getIncludeAwkward() {
    try {
      return localStorage.getItem(STORAGE_KEY_INCLUDE_AWKWARD) === "true";
    } catch (e) {
      return false;
    }
  }

  function setIncludeAwkward(enabled) {
    const val = Boolean(enabled);
    try {
      localStorage.setItem(STORAGE_KEY_INCLUDE_AWKWARD, val ? "true" : "false");
    } catch (e) {
      console.warn("[spellcheck.js] 어색한 표현 옵션 저장 실패:", e);
    }
    return val;
  }

  // 앞뒤 문장부호·괄호·따옴표·공백 제거 (내 단어장 저장 및 2중 필터 기준)
  function stripOuterPunctuation(str) {
    if (typeof str !== "string") return "";
    return str
      .trim()
      .replace(/^[\s.,!?'"‘’“”`~·…•ㆍ()\[\]{}<>「」『』《》〈〉【】:;\/\\\-—–―_+*=|#@$%^&]+/, "")
      .replace(/[\s.,!?'"‘’“”`~·…•ㆍ()\[\]{}<>「」『』《》〈〉【】:;\/\\\-—–―_+*=|#@$%^&]+$/, "")
      .trim();
  }

  function loadUserDictionary() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_USER_DICT);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const unique = [];
      const seen = new Set();
      parsed.forEach(function (w) {
        const clean = stripOuterPunctuation(String(w || ""));
        if (clean && !seen.has(clean)) {
          seen.add(clean);
          unique.push(clean);
        }
      });
      return unique;
    } catch (e) {
      return [];
    }
  }

  function saveUserDictionary(words) {
    try {
      localStorage.setItem(STORAGE_KEY_USER_DICT, JSON.stringify(words));
    } catch (e) {
      console.warn("[spellcheck.js] 내 단어장 저장 실패:", e);
    }
  }

  function addWordToUserDictionary(rawWord) {
    const clean = stripOuterPunctuation(rawWord);
    if (!clean) return { added: false, word: "" };
    const words = loadUserDictionary();
    if (words.indexOf(clean) === -1) {
      words.push(clean);
      saveUserDictionary(words);
      return { added: true, word: clean };
    }
    return { added: false, word: clean };
  }

  function removeWordFromUserDictionary(word) {
    const words = loadUserDictionary().filter(function (w) { return w !== word; });
    saveUserDictionary(words);
    return words;
  }

  // --------------------------------------------------------------------------
  // 2. AI 프롬프트 구성 및 JSON 안전 파싱
  // --------------------------------------------------------------------------
  function buildSpellcheckUserMessage(text, dictWords) {
    // 1차 필터: 현재 본문에 실제로 포함된 저장 단어만 골라 프롬프트에 전달
    const relevantWords = dictWords.filter(function (w) {
      return w && text.indexOf(w) !== -1;
    });

    const parts = [];
    if (relevantWords.length > 0) {
      parts.push("[제외 단어 (사용자 사전에 등록된 고유명사·의도적 표기 — 오류 지적 금지)]\n" + relevantWords.join(", "));
    }
    parts.push("[검사 대상 원문]\n" + text);
    return parts.join("\n\n---\n\n");
  }

  function normalizeCategory(rawCat) {
    const c = String(rawCat || "").trim().toLowerCase();
    if (c === "typo" || c.indexOf("오타") !== -1) return "typo";
    if (c === "spacing" || c.indexOf("띄어쓰기") !== -1) return "spacing";
    if (c === "awkward" || c.indexOf("어색") !== -1 || c.indexOf("표현") !== -1 || c.indexOf("문맥") !== -1) return "awkward";
    return "spelling";
  }

  function safeParseSpellcheckJson(rawText) {
    let cleaned = String(rawText || "").trim();
    // 코드펜스 제거
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

    let parsed = null;
    try {
      parsed = JSON.parse(cleaned);
    } catch (e1) {
      const firstBrace = cleaned.indexOf("{");
      const lastBrace = cleaned.lastIndexOf("}");
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        try {
          parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
        } catch (e2) {
          parsed = null;
        }
      }
      if (!parsed) {
        const firstBracket = cleaned.indexOf("[");
        const lastBracket = cleaned.lastIndexOf("]");
        if (firstBracket !== -1 && lastBracket > firstBracket) {
          try {
            parsed = { issues: JSON.parse(cleaned.slice(firstBracket, lastBracket + 1)) };
          } catch (e3) {
            parsed = null;
          }
        }
      }
    }

    if (!parsed || typeof parsed !== "object") {
      throw new Error("AI 응답을 JSON 형식으로 해석하지 못했습니다.");
    }

    const rawList = Array.isArray(parsed)
      ? parsed
      : (Array.isArray(parsed.issues) ? parsed.issues : []);

    const dictSet = new Set(loadUserDictionary());
    const valid = [];

    rawList.forEach(function (item) {
      if (!item || typeof item !== "object") return;
      const original = typeof item.original === "string" ? item.original : "";
      const suggestion = typeof item.suggestion === "string" ? item.suggestion : "";
      if (!original || original === suggestion) return;

      // 2차 필터: 문장부호 제거 기준으로 내 단어장과 일치하는 항목 제외
      const normalizedOrig = stripOuterPunctuation(original);
      if (normalizedOrig && dictSet.has(normalizedOrig)) return;

      valid.push({
        category: normalizeCategory(item.category),
        original: original,
        suggestion: suggestion,
        reason: typeof item.reason === "string" ? item.reason.trim() : "",
        before: typeof item.before === "string" ? item.before : "",
        after: typeof item.after === "string" ? item.after : ""
      });
    });

    return valid;
  }

  // --------------------------------------------------------------------------
  // 3. 정밀 위치 매핑 (before/after 문맥 탐색 + 겹침 방지 + 실패 항목 분리)
  // --------------------------------------------------------------------------
  function rangesOverlap(aStart, aEnd, bStart, bEnd) {
    return aStart < bEnd && bStart < aEnd;
  }

  function isRangeOccupied(occupied, start, end) {
    for (let i = 0; i < occupied.length; i++) {
      if (rangesOverlap(occupied[i].start, occupied[i].end, start, end)) {
        return true;
      }
    }
    return false;
  }

  function findAllOccurrences(haystack, needle) {
    const indices = [];
    if (!needle) return indices;
    let from = 0;
    while (from <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, from);
      if (idx === -1) break;
      indices.push(idx);
      from = idx + 1;
    }
    return indices;
  }

  function scoreContextMatch(text, start, end, before, after) {
    let score = 0;
    if (before) {
      const checkLen = Math.min(before.length, start);
      const actualBefore = text.slice(start - checkLen, start);
      const targetBefore = before.slice(before.length - checkLen);
      let suffixMatch = 0;
      for (let i = 1; i <= checkLen; i++) {
        if (actualBefore[actualBefore.length - i] === targetBefore[targetBefore.length - i]) {
          suffixMatch++;
        } else {
          break;
        }
      }
      score += suffixMatch * 3;
      if (suffixMatch === before.length && before.length > 0) score += 20;
    }
    if (after) {
      const checkLen = Math.min(after.length, text.length - end);
      const actualAfter = text.slice(end, end + checkLen);
      const targetAfter = after.slice(0, checkLen);
      let prefixMatch = 0;
      for (let i = 0; i < checkLen; i++) {
        if (actualAfter[i] === targetAfter[i]) {
          prefixMatch++;
        } else {
          break;
        }
      }
      score += prefixMatch * 3;
      if (prefixMatch === after.length && after.length > 0) score += 20;
    }
    return score;
  }

  function locateIssuesInText(text, rawIssues) {
    const mapped = [];
    const unmatched = [];
    const occupied = [];
    let cursor = 0;
    let seq = 1;

    rawIssues.forEach(function (item) {
      const orig = item.original;
      const before = item.before || "";
      const after = item.after || "";
      let chosenStart = -1;

      // 1단계: before + original + after 완전 문맥 일치
      if (before || after) {
        const fullNeedle = before + orig + after;
        const fullHits = findAllOccurrences(text, fullNeedle)
          .map(function (idx) { return idx + before.length; })
          .filter(function (s) { return !isRangeOccupied(occupied, s, s + orig.length); });

        if (fullHits.length > 0) {
          const afterCursor = fullHits.find(function (s) { return s >= cursor; });
          chosenStart = afterCursor !== undefined ? afterCursor : fullHits[0];
        }
      }

      // 2단계: 단측 문맥(before+original 또는 original+after) 일치
      if (chosenStart === -1 && (before || after)) {
        const candidateSet = new Set();
        if (before) {
          findAllOccurrences(text, before + orig).forEach(function (idx) {
            const s = idx + before.length;
            if (!isRangeOccupied(occupied, s, s + orig.length)) candidateSet.add(s);
          });
        }
        if (after) {
          findAllOccurrences(text, orig + after).forEach(function (idx) {
            if (!isRangeOccupied(occupied, idx, idx + orig.length)) candidateSet.add(idx);
          });
        }
        const candidates = Array.from(candidateSet).sort(function (a, b) { return a - b; });
        if (candidates.length > 0) {
          let bestS = candidates[0];
          let bestScore = -1;
          candidates.forEach(function (s) {
            const sc = scoreContextMatch(text, s, s + orig.length, before, after) + (s >= cursor ? 2 : 0);
            if (sc > bestScore) {
              bestScore = sc;
              bestS = s;
            }
          });
          chosenStart = bestS;
        }
      }

      // 3단계: original 단독 전체 탐색 (문맥 부분 일치 점수 + 순차 근접도)
      if (chosenStart === -1) {
        const allHits = findAllOccurrences(text, orig)
          .filter(function (s) { return !isRangeOccupied(occupied, s, s + orig.length); });

        if (allHits.length > 0) {
          let bestS = allHits[0];
          let bestScore = -1;
          allHits.forEach(function (s) {
            const ctxScore = scoreContextMatch(text, s, s + orig.length, before, after);
            const orderBonus = s >= cursor ? 1 : 0;
            const total = ctxScore * 10 + orderBonus;
            if (total > bestScore) {
              bestScore = total;
              bestS = s;
            }
          });
          chosenStart = bestS;
        }
      }

      if (chosenStart === -1) {
        unmatched.push({
          category: item.category,
          original: orig,
          suggestion: item.suggestion,
          reason: item.reason
        });
        return;
      }

      const end = chosenStart + orig.length;
      occupied.push({ start: chosenStart, end: end });
      cursor = end;

      mapped.push({
        id: "sp_" + (seq++),
        category: item.category,
        original: orig,
        suggestion: item.suggestion,
        reason: item.reason,
        start: chosenStart,
        end: end,
        status: "pending" // "pending" | "applied" | "ignored" | "saved_word"
      });
    });

    mapped.sort(function (a, b) { return a.start - b.start; });
    return { mapped: mapped, unmatched: unmatched };
  }

  // --------------------------------------------------------------------------
  // 4. 필터링 및 세션 조회 헬퍼
  // --------------------------------------------------------------------------
  function getVisiblePendingIssues(session) {
    const includeAwkward = getIncludeAwkward();
    return session.issues.filter(function (it) {
      if (it.status !== "pending") return false;
      if (!includeAwkward && it.category === "awkward") return false;
      return true;
    });
  }

  function getHiddenAwkwardCount(session) {
    if (getIncludeAwkward()) return 0;
    return session.issues.filter(function (it) {
      return it.status === "pending" && it.category === "awkward";
    }).length;
  }

  function getVisibleUnmatched(session) {
    const includeAwkward = getIncludeAwkward();
    return session.unmatched.filter(function (it) {
      if (!includeAwkward && it.category === "awkward") return false;
      return true;
    });
  }

  function ensureActiveIssue(session, preferredVisibleIndex) {
    const visible = getVisiblePendingIssues(session);
    if (visible.length === 0) {
      session.activeIssueId = null;
      session.reasonExpanded = false;
      return null;
    }

    if (preferredVisibleIndex !== undefined && preferredVisibleIndex !== null) {
      const idx = preferredVisibleIndex < visible.length ? preferredVisibleIndex : 0;
      session.activeIssueId = visible[idx].id;
      session.reasonExpanded = false;
      return visible[idx];
    }

    const found = visible.find(function (it) { return it.id === session.activeIssueId; });
    if (found) return found;

    session.activeIssueId = visible[0].id;
    session.reasonExpanded = false;
    return visible[0];
  }

  // --------------------------------------------------------------------------
  // 5. 헤더 버튼 로딩/활성 상태 동기화
  // --------------------------------------------------------------------------
  function updateHeaderSpellButton(key) {
    const btn = $("btn-spell-" + key);
    if (!btn) return;
    const session = getOrCreateSession(key);

    if (session.isLoading) {
      btn.disabled = true;
      btn.innerText = "⏳ 검사 중...";
      btn.classList.add("is-loading");
    } else {
      btn.disabled = false;
      btn.innerText = "✨ 맞춤법";
      btn.classList.remove("is-loading");
    }
    btn.classList.toggle("is-active", session.active);
  }

  // --------------------------------------------------------------------------
  // 6. 검사 모드 DOM 생성 및 렌더링
  // --------------------------------------------------------------------------
  function ensureSpellPanel(key) {
    const body = $("body_" + key);
    const textarea = getTextareaByKey(key);
    if (!body || !textarea) return null;

    let panel = $("spell-panel-" + key);
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "spell-panel-" + key;
      panel.className = "spell-mode-panel";
      body.insertBefore(panel, textarea.nextSibling);
    }
    return panel;
  }

  function renderSpellPanel(key, options) {
    const opts = options || {};
    const session = getOrCreateSession(key);
    const textarea = getTextareaByKey(key);
    const sec = $("sec_" + key);
    if (!textarea) return;

    if (!session.active) {
      const existing = $("spell-panel-" + key);
      if (existing) existing.remove();
      textarea.classList.remove("spell-textarea-hidden");
      if (sec) sec.classList.remove("is-spellcheck-mode");
      updateHeaderSpellButton(key);
      return;
    }

    textarea.classList.add("spell-textarea-hidden");
    if (sec) sec.classList.add("is-spellcheck-mode");
    updateHeaderSpellButton(key);

    const panel = ensureSpellPanel(key);
    if (!panel) return;

    // 기존 스크롤 위치 보존
    const prevView = panel.querySelector(".spell-highlight-view");
    const prevScrollTop = prevView ? prevView.scrollTop : 0;

    const visible = getVisiblePendingIssues(session);
    const activeIssue = ensureActiveIssue(session);
    const activeIndex = activeIssue
      ? visible.findIndex(function (it) { return it.id === activeIssue.id; })
      : -1;
    const includeAwkward = getIncludeAwkward();
    const hiddenAwkwardCount = getHiddenAwkwardCount(session);
    const visibleUnmatched = getVisibleUnmatched(session);

    panel.innerHTML = "";

    // ── 상단 바 (2줄 구성) ──
    const topBar = document.createElement("div");
    topBar.className = "spell-top-bar";

    // 1줄: 상태/건수 + [맞춤법 검사 다시 실행] [검사 종료]
    const row1 = document.createElement("div");
    row1.className = "spell-top-row1";

    const statusEl = document.createElement("div");
    statusEl.className = "spell-status-text";

    if (session.isLoading) {
      statusEl.classList.add("is-loading");
      statusEl.textContent = "맞춤법을 검사하고 있습니다...";
    } else if (session.hasError) {
      statusEl.classList.add("is-error");
      statusEl.textContent = "맞춤법 검사 중 오류가 발생했습니다";
    } else if (visible.length > 0) {
      const strong = document.createElement("strong");
      strong.className = "spell-count-num";
      strong.textContent = String(visible.length);
      statusEl.appendChild(document.createTextNode("맞춤법 오류가 "));
      statusEl.appendChild(strong);
      statusEl.appendChild(document.createTextNode("개 있습니다"));
    } else if (session.hadInitialIssues) {
      statusEl.classList.add("is-done");
      statusEl.textContent = hiddenAwkwardCount > 0
        ? "맞춤법 검사를 완료했습니다 (어색한 표현 " + hiddenAwkwardCount + "건 숨김)"
        : "모든 맞춤법 검사를 완료했습니다";
    } else {
      statusEl.classList.add("is-done");
      statusEl.textContent = hiddenAwkwardCount > 0
        ? "맞춤법 오류가 없습니다 (어색한 표현 " + hiddenAwkwardCount + "건 숨김)"
        : "맞춤법 오류가 없습니다";
    }

    const topActions = document.createElement("div");
    topActions.className = "spell-top-actions";

    const rerunBtn = document.createElement("button");
    rerunBtn.type = "button";
    rerunBtn.className = "spell-top-btn spell-btn-rerun";
    rerunBtn.disabled = session.isLoading;
    rerunBtn.title = "현재 본문 기준으로 맞춤법 검사 다시 실행";
    rerunBtn.innerHTML = session.isLoading
      ? "⏳ 검사 중..."
      : '<span class="spell-label-full">맞춤법 검사 다시 실행</span><span class="spell-label-short">다시 실행</span>';
    rerunBtn.onclick = function () {
      runAiSpellcheck(key);
    };

    const exitBtn = document.createElement("button");
    exitBtn.type = "button";
    exitBtn.className = "spell-top-btn spell-btn-exit";
    exitBtn.title = "검사 모드를 종료하고 일반 편집 창으로 복귀";
    exitBtn.innerHTML = '<span class="spell-label-full">검사 종료</span><span class="spell-label-short">종료</span>';
    exitBtn.onclick = function () {
      closeSpellcheckMode(key);
    };

    topActions.appendChild(rerunBtn);
    topActions.appendChild(exitBtn);
    row1.appendChild(statusEl);
    row1.appendChild(topActions);

    // 2줄 (보조 줄): ☐ 어색한 표현 포함 + [내 단어장]
    const row2 = document.createElement("div");
    row2.className = "spell-top-row2";

    const awkwardLabel = document.createElement("label");
    awkwardLabel.className = "spell-awkward-toggle";

    const awkwardCheckbox = document.createElement("input");
    awkwardCheckbox.type = "checkbox";
    awkwardCheckbox.checked = includeAwkward;
    awkwardCheckbox.onchange = function () {
      setIncludeAwkward(awkwardCheckbox.checked);
      // AI 재호출 없이 열려 있는 모든 검사 모드 창 즉시 갱신
      SPELLCHECK_ALLOWED_KEYS.forEach(function (k) {
        if (sessions[k] && sessions[k].active) {
          renderSpellPanel(k, { scrollActive: true });
        }
      });
    };

    const awkwardText = document.createElement("span");
    awkwardText.textContent = "어색한 표현 포함";

    awkwardLabel.appendChild(awkwardCheckbox);
    awkwardLabel.appendChild(awkwardText);

    const dictBtn = document.createElement("button");
    dictBtn.type = "button";
    dictBtn.className = "spell-dict-btn";
    dictBtn.textContent = "내 단어장";
    dictBtn.title = "저장된 내 단어장 보기 및 삭제";
    dictBtn.onclick = function () {
      openSpellDictionaryModal();
    };

    row2.appendChild(awkwardLabel);
    row2.appendChild(dictBtn);

    topBar.appendChild(row1);
    topBar.appendChild(row2);
    panel.appendChild(topBar);

    // ── 매핑 실패 안내 줄 (누락 방지) ──
    if (!session.isLoading && visibleUnmatched.length > 0) {
      const unmatchedBar = document.createElement("div");
      unmatchedBar.className = "spell-unmatched-notice";
      const summaryItems = visibleUnmatched.slice(0, 4).map(function (u) {
        return "“" + u.original + "”→“" + u.suggestion + "”";
      });
      const moreText = visibleUnmatched.length > 4 ? " 외 " + (visibleUnmatched.length - 4) + "건" : "";
      unmatchedBar.textContent = "⚠️ 본문 위치를 찾지 못한 제안 " + visibleUnmatched.length + "건: " + summaryItems.join(", ") + moreText;
      panel.appendChild(unmatchedBar);
    }

    // ── 읽기 전용 하이라이트 보기 창 ──
    const view = document.createElement("div");
    view.className = "spell-highlight-view";
    if (session.isLoading) {
      view.classList.add("is-loading");
    }

    const text = textarea.value || "";
    const sortedVisible = visible.slice().sort(function (a, b) { return a.start - b.start; });
    let pos = 0;

    sortedVisible.forEach(function (item) {
      if (item.start < pos || item.end > text.length) return;
      if (item.start > pos) {
        view.appendChild(document.createTextNode(text.slice(pos, item.start)));
      }
      const mark = document.createElement("span");
      const isAwk = item.category === "awkward";
      const isActive = activeIssue && item.id === activeIssue.id;
      mark.className = "spell-mark " + (isAwk ? "spell-mark-awkward" : "spell-mark-error") + (isActive ? " is-active" : "");
      mark.dataset.issueId = item.id;
      mark.textContent = text.slice(item.start, item.end);
      mark.title = (CATEGORY_LABELS[item.category] || "맞춤법 오류") + ": " + item.suggestion;
      mark.onclick = function () {
        if (session.isLoading) return;
        session.activeIssueId = item.id;
        session.reasonExpanded = false;
        renderSpellPanel(key, { scrollActive: false });
      };
      view.appendChild(mark);
      pos = item.end;
    });

    if (pos < text.length) {
      view.appendChild(document.createTextNode(text.slice(pos)));
    }

    panel.appendChild(view);

    // 스크롤 복원 또는 활성 항목으로 이동
    view.scrollTop = prevScrollTop;
    if (opts.scrollActive && activeIssue) {
      const activeMark = view.querySelector(".spell-mark.is-active");
      if (activeMark && typeof activeMark.scrollIntoView === "function") {
        activeMark.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    }

    // ── 하단 고정 수정 카드 (compact 3행) ──
    if (!session.isLoading && activeIssue) {
      const card = document.createElement("div");
      card.className = "spell-fix-card";

      // 1행: 원문 조각(물결 밑줄) + 오류 유형 + 오른쪽 도움말 토글(ⓘ)
      const cardRow1 = document.createElement("div");
      cardRow1.className = "spell-card-row1";

      const origWrap = document.createElement("div");
      origWrap.className = "spell-card-orig-wrap";

      const origSpan = document.createElement("span");
      origSpan.className = "spell-card-orig " + (activeIssue.category === "awkward" ? "is-awkward" : "is-error");
      origSpan.textContent = activeIssue.original;

      const catBadge = document.createElement("span");
      catBadge.className = "spell-cat-badge " + (activeIssue.category === "awkward" ? "is-awkward" : "is-error");
      catBadge.textContent = CATEGORY_LABELS[activeIssue.category] || "맞춤법 오류";

      origWrap.appendChild(origSpan);
      origWrap.appendChild(catBadge);

      const infoBtn = document.createElement("button");
      infoBtn.type = "button";
      infoBtn.className = "spell-info-btn" + (session.reasonExpanded ? " is-open" : "");
      infoBtn.setAttribute("aria-expanded", session.reasonExpanded ? "true" : "false");
      infoBtn.title = "수정 이유 보기/접기";
      infoBtn.textContent = "ⓘ";
      infoBtn.onclick = function () {
        session.reasonExpanded = !session.reasonExpanded;
        infoBtn.classList.toggle("is-open", session.reasonExpanded);
        infoBtn.setAttribute("aria-expanded", session.reasonExpanded ? "true" : "false");
        reasonBox.classList.toggle("is-open", session.reasonExpanded);
      };

      cardRow1.appendChild(origWrap);
      cardRow1.appendChild(infoBtn);
      card.appendChild(cardRow1);

      // 도움말 이유 박스 (기본 접힘)
      const reasonBox = document.createElement("div");
      reasonBox.className = "spell-reason-box" + (session.reasonExpanded ? " is-open" : "");
      reasonBox.textContent = activeIssue.reason || "표준 한국어 맞춤법·띄어쓰기 기준에 따른 수정 제안입니다.";
      card.appendChild(reasonBox);

      // 2행: 편집 가능한 수정 입력창 (AI 제안 기본 입력, 줄바꿈 포함 제안도 안전 지원)
      const cardRow2 = document.createElement("div");
      cardRow2.className = "spell-card-row2";

      const editInput = document.createElement("textarea");
      editInput.className = "spell-edit-input";
      editInput.rows = 1;
      editInput.value = activeIssue.suggestion;
      editInput.setAttribute("spellcheck", "false");
      editInput.setAttribute("aria-label", "수정 제안 입력");
      editInput.placeholder = "수정할 내용을 입력하세요";

      const syncEditHeight = function () {
        editInput.style.height = "auto";
        editInput.style.height = Math.min(Math.max(editInput.scrollHeight, 30), 84) + "px";
      };
      editInput.addEventListener("input", syncEditHeight);
      editInput.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          applyActiveSpellIssue(key, editInput.value);
        }
      });

      cardRow2.appendChild(editInput);
      card.appendChild(cardRow2);

      // 3행: 진행률(맞춤법 검사 1/N) + [내 단어 저장] + [무시] + [수정]
      const cardRow3 = document.createElement("div");
      cardRow3.className = "spell-card-row3";

      const progressEl = document.createElement("div");
      progressEl.className = "spell-progress";
      progressEl.innerHTML = '<span class="spell-progress-label">맞춤법 검사 </span><strong>' + (activeIndex + 1) + "</strong>/" + visible.length;

      const btnGroup = document.createElement("div");
      btnGroup.className = "spell-card-actions";

      const saveWordBtn = document.createElement("button");
      saveWordBtn.type = "button";
      saveWordBtn.className = "spell-action-btn spell-btn-saveword";
      saveWordBtn.textContent = "내 단어 저장";
      saveWordBtn.title = "이 단어를 내 단어장에 저장하고 현재 항목만 닫기";
      saveWordBtn.onclick = function () {
        saveActiveWordAndDismiss(key);
      };

      const ignoreBtn = document.createElement("button");
      ignoreBtn.type = "button";
      ignoreBtn.className = "spell-action-btn spell-btn-ignore";
      ignoreBtn.textContent = "무시";
      ignoreBtn.title = "이번 검사에서만 이 항목을 닫기";
      ignoreBtn.onclick = function () {
        ignoreActiveSpellIssue(key);
      };

      const applyBtn = document.createElement("button");
      applyBtn.type = "button";
      applyBtn.className = "spell-action-btn spell-btn-apply";
      applyBtn.textContent = "수정";
      applyBtn.title = "입력한 내용으로 본문의 해당 위치만 정밀 수정";
      applyBtn.onclick = function () {
        applyActiveSpellIssue(key, editInput.value);
      };

      btnGroup.appendChild(saveWordBtn);
      btnGroup.appendChild(ignoreBtn);
      btnGroup.appendChild(applyBtn);

      cardRow3.appendChild(progressEl);
      cardRow3.appendChild(btnGroup);
      card.appendChild(cardRow3);

      panel.appendChild(card);

      // 렌더 직후 입력창 높이 맞춤
      syncEditHeight();
    }
  }

  // --------------------------------------------------------------------------
  // 7. 사용자 액션 처리 ([수정] · [무시] · [내 단어 저장] · [검사 종료])
  // --------------------------------------------------------------------------
  function applyActiveSpellIssue(key, replacementText) {
    const session = getOrCreateSession(key);
    const textarea = getTextareaByKey(key);
    if (!session.active || !textarea) return;

    const visible = getVisiblePendingIssues(session);
    const currentIdx = visible.findIndex(function (it) { return it.id === session.activeIssueId; });
    if (currentIdx === -1) return;

    const item = visible[currentIdx];
    const currentText = textarea.value || "";

    // 현재 오프셋이 원문과 일치하는지 최종 검증
    const sliceAtPos = currentText.slice(item.start, item.end);
    if (sliceAtPos !== item.original) {
      showMacAlert("위치 불일치", "본문이 변경되어 해당 위치를 정확히 수정할 수 없습니다.\n'맞춤법 검사 다시 실행'을 눌러주세요.");
      return;
    }

    const replacement = typeof replacementText === "string" ? replacementText : item.suggestion;
    const nextText = currentText.slice(0, item.start) + replacement + currentText.slice(item.end);
    const delta = replacement.length - (item.end - item.start);

    // 뒤쪽 모든 항목(숨김 포함)의 인덱스 보정
    session.issues.forEach(function (other) {
      if (other.id === item.id) return;
      if (other.start >= item.end) {
        other.start += delta;
        other.end += delta;
      }
    });

    item.status = "applied";
    textarea.value = nextText;

    // 기존 에디터 입력 흐름으로 글자 수·읽기 시간·히스토리·수정 상태만 반영 (자동 저장 금지)
    if (typeof handleFieldInput === "function") {
      handleFieldInput(key);
    }

    ensureActiveIssue(session, currentIdx);
    renderSpellPanel(key, { scrollActive: true });
  }

  function ignoreActiveSpellIssue(key) {
    const session = getOrCreateSession(key);
    if (!session.active) return;

    const visible = getVisiblePendingIssues(session);
    const currentIdx = visible.findIndex(function (it) { return it.id === session.activeIssueId; });
    if (currentIdx === -1) return;

    visible[currentIdx].status = "ignored";
    ensureActiveIssue(session, currentIdx);
    renderSpellPanel(key, { scrollActive: true });
  }

  function saveActiveWordAndDismiss(key) {
    const session = getOrCreateSession(key);
    if (!session.active) return;

    const visible = getVisiblePendingIssues(session);
    const currentIdx = visible.findIndex(function (it) { return it.id === session.activeIssueId; });
    if (currentIdx === -1) return;

    const item = visible[currentIdx];
    const cleanWord = stripOuterPunctuation(item.original);
    if (cleanWord) {
      addWordToUserDictionary(cleanWord);
    }

    // 본문에 동일 단어가 여러 번 있어도 현재 보고 있는 항목 1건만 닫음 (토스트/취소 안내 없음)
    item.status = "saved_word";
    ensureActiveIssue(session, currentIdx);
    renderSpellPanel(key, { scrollActive: true });
  }

  function closeSpellcheckMode(key) {
    if (!isSupportedKey(key)) return;
    const session = getOrCreateSession(key);
    if (!session.active && !session.isLoading) return;

    session.active = false;
    session.isLoading = false;
    session.hasError = false;
    session.errorMessage = "";
    session.issues = [];
    session.unmatched = [];
    session.activeIssueId = null;
    session.reasonExpanded = false;

    renderSpellPanel(key);

    const cfg = getSectionConfigByKey(key);
    const textarea = getTextareaByKey(key);
    if (textarea && cfg && typeof autoResizeTextarea === "function") {
      autoResizeTextarea(textarea, cfg.minH);
    }
  }

  function closeAllSpellcheckModes() {
    SPELLCHECK_ALLOWED_KEYS.forEach(function (k) {
      closeSpellcheckMode(k);
    });
  }

  // --------------------------------------------------------------------------
  // 8. AI 맞춤법 검사 실행 / 재실행
  // --------------------------------------------------------------------------
  async function runAiSpellcheck(key) {
    if (!isSupportedKey(key)) return;
    const session = getOrCreateSession(key);
    if (session.isLoading) return;

    // 창이 접혀 있으면 자동으로 펼침
    const body = $("body_" + key);
    if (body && body.style.display === "none" && typeof toggleSection === "function") {
      toggleSection(key);
    }

    const textarea = getTextareaByKey(key);
    if (!textarea) return;

    const text = textarea.value || "";
    if (!text.trim()) {
      showMacAlert("검사할 내용 없음", "맞춤법을 검사할 본문 내용을 먼저 입력해주세요.");
      return;
    }

    if (typeof getStoredApiKey !== "function" || !getStoredApiKey()) {
      showMacAlert("API 키 필요", "먼저 'API 키 설정' 창에서 개인 Gemini API 키를 저장해주세요.");
      return;
    }

    if (typeof runGeminiRequest !== "function") {
      showMacAlert("모듈 오류", "Gemini API 통신 모듈(api.js)을 불러오지 못했습니다.");
      return;
    }

    const wasActive = session.active;
    session.isLoading = true;
    session.hasError = false;
    session.errorMessage = "";
    updateHeaderSpellButton(key);
    if (wasActive) {
      renderSpellPanel(key);
    }

    try {
      const dictWords = loadUserDictionary();
      const userMessage = buildSpellcheckUserMessage(text, dictWords);

      const rawResponse = await runGeminiRequest(userMessage, {
        systemInstruction: SPELLCHECK_SYSTEM_INSTRUCTION,
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json"
        }
      });

      // 요청 도중 글 전환 등으로 세션이 강제 취소된 경우 무시
      if (!session.isLoading) return;

      const parsedIssues = safeParseSpellcheckJson(rawResponse);
      const latestText = textarea.value || "";
      const located = locateIssuesInText(latestText, parsedIssues);

      session.issues = located.mapped;
      session.unmatched = located.unmatched;
      session.hadInitialIssues = located.mapped.length > 0;
      session.active = true;
      session.hasError = false;
      session.activeIssueId = null;
      session.reasonExpanded = false;
      ensureActiveIssue(session, 0);
    } catch (err) {
      console.error("[spellcheck.js] AI 맞춤법 검사 오류:", err);
      const errText = (err && err.message) ? err.message : String(err || "알 수 없는 오류");
      session.hasError = true;
      session.errorMessage = errText;
      showMacAlert("맞춤법 검사 오류", "AI 맞춤법 검사 중 문제가 발생했습니다.\n" + errText);
    } finally {
      session.isLoading = false;
      updateHeaderSpellButton(key);
      if (session.active) {
        renderSpellPanel(key, { scrollActive: true });
      }
    }
  }

  // --------------------------------------------------------------------------
  // 9. '내 단어장' 삭제 전용 Mac 스타일 모달
  // --------------------------------------------------------------------------
  function renderSpellDictionaryList() {
    const listWrap = $("spellDictList");
    if (!listWrap) return;

    const words = loadUserDictionary();
    listWrap.innerHTML = "";

    if (words.length === 0) {
      const emptyEl = document.createElement("p");
      emptyEl.className = "spell-dict-empty";
      emptyEl.textContent = "저장된 단어가 없습니다.";
      listWrap.appendChild(emptyEl);
      return;
    }

    words.forEach(function (word) {
      const chip = document.createElement("span");
      chip.className = "spell-dict-chip";

      const wordText = document.createElement("span");
      wordText.className = "spell-dict-word";
      wordText.textContent = word;

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "spell-dict-del";
      delBtn.textContent = "×";
      delBtn.setAttribute("aria-label", word + " 삭제");
      delBtn.title = "단어 삭제";
      delBtn.onclick = function () {
        removeWordFromUserDictionary(word);
        renderSpellDictionaryList();
      };

      chip.appendChild(wordText);
      chip.appendChild(delBtn);
      listWrap.appendChild(chip);
    });
  }

  function openSpellDictionaryModal() {
    const modal = $("spell-dict-modal");
    if (!modal) return;

    renderSpellDictionaryList();
    modal.classList.remove("hidden");

    const closeBtn = $("spell-dict-close");
    if (closeBtn && !closeBtn.dataset.bound) {
      closeBtn.dataset.bound = "1";
      closeBtn.onclick = closeSpellDictionaryModal;
    }

    if (!modal.dataset.boundOverlay) {
      modal.dataset.boundOverlay = "1";
      modal.addEventListener("click", function (e) {
        if (e.target === modal) {
          closeSpellDictionaryModal();
        }
      });
    }
  }

  function closeSpellDictionaryModal() {
    const modal = $("spell-dict-modal");
    if (modal) modal.classList.add("hidden");
  }

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      const modal = $("spell-dict-modal");
      if (modal && !modal.classList.contains("hidden")) {
        closeSpellDictionaryModal();
      }
    }
  });

  // 전역 공개 API
  global.runAiSpellcheck = runAiSpellcheck;
  global.closeSpellcheckMode = closeSpellcheckMode;
  global.closeAllSpellcheckModes = closeAllSpellcheckModes;
  global.openSpellDictionaryModal = openSpellDictionaryModal;
  global.closeSpellDictionaryModal = closeSpellDictionaryModal;

  // 테스트·검증용 내부 헬퍼 노출
  global._SpellcheckEngine = {
    stripOuterPunctuation: stripOuterPunctuation,
    safeParseSpellcheckJson: safeParseSpellcheckJson,
    locateIssuesInText: locateIssuesInText,
    loadUserDictionary: loadUserDictionary,
    addWordToUserDictionary: addWordToUserDictionary,
    removeWordFromUserDictionary: removeWordFromUserDictionary,
    getIncludeAwkward: getIncludeAwkward,
    setIncludeAwkward: setIncludeAwkward,
    getSession: getOrCreateSession
  };
})(window);
