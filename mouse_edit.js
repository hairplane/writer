/* ==========================================================================
- mouse_edit.js (v1.9): 내부·외부 구분 없이 가장 최근에 복사/잘라내기한 텍스트가 우선 적용되도록 타임스탬프 기반 최근 클립보드 동기화 및 navigator.clipboard.readText() 우선 조회 보강
[BOM] index(v7.08) / core.js(v1.02) / sheet.js(v7.00) / api.js(v1.10) / app.js(v7.05) / core.css(v1.02) / style.css(v7.11) / mouse_edit.js(v1.9)
========================================================================== */

(function (global) {
  "use strict";

  window._V_MOUSE_EDIT = "v1.9";

  const MULTI_TAP_WINDOW_MS = 500;
  const TOUCH_GHOST_CLICK_GUARD_MS = 700;
  const LONG_PRESS_MS = 400;
  const MOVE_CANCEL_PX = 10;
  const FLOATING_BAR_ID = "mouse-edit-floating-bar";
  const STYLE_TAG_ID = "mouse-edit-helper-style";

  const DEFAULT_OPTIONS = {
    selector: "textarea, input[type='text']",
    onTextChange: null,
    onSelectionChange: null,
    labels: {
      copy: "복사",
      paste: "붙여넣기",
      cut: "잘라내기",
      selectAll: "전체선택"
    }
  };

  let state = {
    initialized: false,
    options: Object.assign({}, DEFAULT_OPTIONS, {
      labels: Object.assign({}, DEFAULT_OPTIONS.labels)
    }),
    tapCount: 0,
    lastTapTime: 0,
    lastTapTarget: null,
    lastTouchTime: 0,
    lastCaretPos: 0,
    lastCaretTarget: null,
    activeElement: null,
    internalClipboard: "",
    internalClipboardTime: 0,
    lastExternalFocusTime: 0,
    floatingBar: null,
    buttons: {
      copy: null,
      paste: null,
      cut: null,
      selectAll: null
    },
    hideTimer: null,
    resetTapTimer: null,
    longPressTimer: null,
    longPressTriggered: false,
    touchStartX: 0,
    touchStartY: 0,
    suppressNextSelectionHide: false,
    isApplyingProgrammaticSelection: false
  };

  function isTargetElement(el) {
    if (!el || !(el instanceof Element)) return false;
    if (el.closest("#" + FLOATING_BAR_ID)) return false;
    if (typeof state.options.selector === "function") {
      return Boolean(state.options.selector(el));
    }
    return el.matches(state.options.selector);
  }

  function isTextInputElement(el) {
    if (!el) return false;
    const tag = el.tagName ? el.tagName.toUpperCase() : "";
    if (tag === "TEXTAREA") return true;
    if (tag === "INPUT") {
      const type = (el.type || "text").toLowerCase();
      return type === "text" || type === "search" || type === "url" || type === "tel" || type === "email";
    }
    return false;
  }

  function isRecentTouchEvent() {
    return (Date.now() - state.lastTouchTime) < TOUCH_GHOST_CLICK_GUARD_MS;
  }

  function injectHelperStyle() {
    if (document.getElementById(STYLE_TAG_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_TAG_ID;
    style.textContent = [
      "textarea, input[type='text'] {",
      "  -webkit-touch-callout: none;",
      "}"
    ].join("\n");
    document.head.appendChild(style);
  }

  // 스페이스 또는 기호로 구분되는 단어 경계 계산
  function isWordSeparatorChar(ch) {
    if (!ch) return true;
    if (/\s/.test(ch)) return true;
    return !/[A-Za-z0-9가-힣ㄱ-ㅎㅏ-ㅣ_]/.test(ch);
  }

  function findWordRange(text, pos) {
    const len = text.length;
    if (len === 0) return { start: 0, end: 0 };

    let clamped = Math.max(0, Math.min(pos, len));
    if (clamped === len && len > 0) {
      clamped = len - 1;
    }

    let start = clamped;
    let end = clamped;

    if (isWordSeparatorChar(text[start])) {
      while (start > 0 && isWordSeparatorChar(text[start - 1])) {
        start--;
      }
      if (start > 0 && !isWordSeparatorChar(text[start - 1])) {
        end = start;
        while (start > 0 && !isWordSeparatorChar(text[start - 1])) {
          start--;
        }
        return { start: start, end: end };
      }

      end = clamped;
      while (end < len && isWordSeparatorChar(text[end])) {
        end++;
      }
      start = end;
      while (end < len && !isWordSeparatorChar(text[end])) {
        end++;
      }
      return { start: start, end: end };
    }

    while (start > 0 && !isWordSeparatorChar(text[start - 1])) {
      start--;
    }
    while (end < len && !isWordSeparatorChar(text[end])) {
      end++;
    }

    return { start: start, end: end };
  }

  // 엔터(\n)로 구분되는 한 단락 전체 범위 계산
  function findParagraphRange(text, pos) {
    const len = text.length;
    if (len === 0) return { start: 0, end: 0 };

    const clamped = Math.max(0, Math.min(pos, len));
    const searchIndex = clamped === len && len > 0 ? len - 1 : clamped;

    const prevNewline = text.lastIndexOf("\n", searchIndex - 1);
    const start = prevNewline === -1 ? 0 : prevNewline + 1;

    const nextNewline = text.indexOf("\n", searchIndex);
    const end = nextNewline === -1 ? len : nextNewline;

    return { start: start, end: end };
  }

  function resetTapCounter() {
    state.tapCount = 0;
    state.lastTapTime = 0;
    state.lastTapTarget = null;
    if (state.resetTapTimer) {
      clearTimeout(state.resetTapTimer);
      state.resetTapTimer = null;
    }
  }

  function armTapResetTimer() {
    if (state.resetTapTimer) {
      clearTimeout(state.resetTapTimer);
    }
    state.resetTapTimer = setTimeout(function () {
      resetTapCounter();
    }, MULTI_TAP_WINDOW_MS);
  }

  function clearLongPressTimer() {
    if (state.longPressTimer) {
      clearTimeout(state.longPressTimer);
      state.longPressTimer = null;
    }
  }

  function selectRangeAndShowBar(el, start, end) {
    if (!el || !isTextInputElement(el)) return;
    state.isApplyingProgrammaticSelection = true;
    state.activeElement = el;
    el.focus({ preventScroll: true });
    try {
      el.setSelectionRange(start, end);
    } catch (e) {
      // 일부 input 타입 예외 방어
    }
    positionAndShowFloatingBar(el, false);

    requestAnimationFrame(function () {
      if (document.activeElement === el) {
        try {
          if (el.selectionStart !== start || el.selectionEnd !== end) {
            el.setSelectionRange(start, end);
          }
        } catch (err) {
          // 예외 방어
        }
        positionAndShowFloatingBar(el, false);
      }
      setTimeout(function () {
        state.isApplyingProgrammaticSelection = false;
      }, 30);
    });
  }

  function storeInternalClipboard(text) {
    state.internalClipboard = text;
    state.internalClipboardTime = Date.now();
  }

  function copyTextToClipboard(text, fallbackEl) {
    if (!text) return Promise.resolve(false);
    storeInternalClipboard(text);

    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text).then(
        function () {
          return true;
        },
        function () {
          return execCommandCopyFallback(text, fallbackEl);
        }
      );
    }
    return Promise.resolve(execCommandCopyFallback(text, fallbackEl));
  }

  // 외부·내부 구분 없이 가장 최근에 복사된 텍스트를 우선 조회
  function readLatestClipboardText() {
    const hasExternalActivityAfterInternal =
      state.lastExternalFocusTime > state.internalClipboardTime;

    function readSystemClipboard() {
      if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
        return navigator.clipboard.readText().then(
          function (txt) {
            return typeof txt === "string" ? txt : "";
          },
          function () {
            return "";
          }
        );
      }
      return Promise.resolve("");
    }

    if (hasExternalActivityAfterInternal) {
      return readSystemClipboard().then(function (sysText) {
        if (sysText) return sysText;
        return state.internalClipboard || "";
      });
    }

    if (state.internalClipboard) {
      return readSystemClipboard().then(function (sysText) {
        return sysText || state.internalClipboard;
      });
    }

    return readSystemClipboard();
  }

  function execCommandCopyFallback(text, fallbackEl) {
    try {
      const tempArea = document.createElement("textarea");
      tempArea.value = text;
      tempArea.setAttribute("readonly", "");
      tempArea.style.position = "fixed";
      tempArea.style.top = "-9999px";
      tempArea.style.left = "-9999px";
      document.body.appendChild(tempArea);
      tempArea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(tempArea);
      if (fallbackEl && isTextInputElement(fallbackEl)) {
        fallbackEl.focus({ preventScroll: true });
      }
      return Boolean(ok);
    } catch (e) {
      return false;
    }
  }

  function notifyTextChange(el) {
    if (!el) return;
    const event = new Event("input", { bubbles: true });
    el.dispatchEvent(event);

    if (typeof state.options.onTextChange === "function") {
      state.options.onTextChange(el, el.value);
    }
  }

  function ensureFloatingBar() {
    if (state.floatingBar && document.body.contains(state.floatingBar)) {
      return state.floatingBar;
    }

    const bar = document.createElement("div");
    bar.id = FLOATING_BAR_ID;
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "텍스트 편집 도구");
    bar.style.cssText = [
      "position: fixed;",
      "z-index: 2000;",
      "display: none;",
      "align-items: center;",
      "gap: 4px;",
      "padding: 4px 6px;",
      "background: #0f172a;",
      "border: 1px solid #334155;",
      "border-radius: 6px;",
      "box-shadow: 0 6px 18px rgba(15, 23, 42, 0.25);",
      "user-select: none;",
      "-webkit-user-select: none;",
      "-webkit-touch-callout: none;",
      "word-break: keep-all;"
    ].join(" ");

    const btnStyle = [
      "background: #1e293b;",
      "color: #f8fafc;",
      "border: 1px solid #475569;",
      "border-radius: 4px;",
      "padding: 4px 8px;",
      "font-size: 0.74rem;",
      "font-weight: 700;",
      "line-height: 1.3;",
      "cursor: pointer;",
      "white-space: nowrap;"
    ].join(" ");

    const labels = state.options.labels || DEFAULT_OPTIONS.labels;

    function createBarButton(action, label) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.action = action;
      btn.textContent = label;
      btn.style.cssText = btnStyle;

      btn.addEventListener("mousedown", function (e) {
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener("touchstart", function (e) {
        e.stopPropagation();
      }, { passive: true });
      return btn;
    }

    const btnCopy = createBarButton("copy", labels.copy || "복사");
    const btnPaste = createBarButton("paste", labels.paste || "붙여넣기");
    const btnCut = createBarButton("cut", labels.cut || "잘라내기");
    const btnSelectAll = createBarButton("selectAll", labels.selectAll || "전체선택");

    btnCopy.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      handleCopyAction(btnCopy);
    });

    btnPaste.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      handlePasteAction(btnPaste);
    });

    btnCut.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      handleCutAction(btnCut);
    });

    btnSelectAll.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      handleSelectAllAction();
    });

    bar.appendChild(btnCopy);
    bar.appendChild(btnPaste);
    bar.appendChild(btnCut);
    bar.appendChild(btnSelectAll);
    document.body.appendChild(bar);

    state.floatingBar = bar;
    state.buttons = {
      copy: btnCopy,
      paste: btnPaste,
      cut: btnCut,
      selectAll: btnSelectAll
    };
    return bar;
  }

  function updateFloatingBarButtons(hasSelection) {
    ensureFloatingBar();
    // 선택 블록이 없을 때(0.4초 롱프레스)는 '붙여넣기'·'전체선택' 표시
    if (state.buttons.copy) {
      state.buttons.copy.style.display = hasSelection ? "inline-block" : "none";
    }
    if (state.buttons.cut) {
      state.buttons.cut.style.display = hasSelection ? "inline-block" : "none";
    }
    if (state.buttons.paste) {
      state.buttons.paste.style.display = "inline-block";
    }
    if (state.buttons.selectAll) {
      state.buttons.selectAll.style.display = "inline-block";
    }
  }

  function flashButtonLabel(btn, tempText) {
    if (!btn) return;
    const orig = btn.dataset.origLabel || btn.textContent;
    btn.dataset.origLabel = orig;
    btn.textContent = tempText;
    setTimeout(function () {
      if (btn && document.body.contains(btn)) {
        btn.textContent = btn.dataset.origLabel || orig;
      }
    }, 900);
  }

  function handleCopyAction(btn) {
    const el = state.activeElement;
    if (!el || !isTextInputElement(el)) return;

    const start = el.selectionStart || 0;
    const end = el.selectionEnd || 0;
    if (end <= start) return;

    const selectedText = el.value.slice(start, end);
    copyTextToClipboard(selectedText, el).then(function (ok) {
      if (ok || state.internalClipboard) {
        flashButtonLabel(btn, "복사됨");
      }
    });
  }

  function insertTextAtCaret(el, pasteText) {
    const start = el.selectionStart || 0;
    const end = el.selectionEnd || 0;
    const before = el.value.slice(0, start);
    const after = el.value.slice(end);
    const nextCaret = start + pasteText.length;

    el.value = before + pasteText + after;
    el.focus({ preventScroll: true });
    try {
      el.setSelectionRange(nextCaret, nextCaret);
    } catch (e) {
      // 예외 방어
    }
    state.lastCaretTarget = el;
    state.lastCaretPos = nextCaret;

    notifyTextChange(el);
    hideFloatingBar();
  }

  function handlePasteAction(btn) {
    const el = state.activeElement;
    if (!el || !isTextInputElement(el)) return;
    if (el.readOnly || el.disabled) return;

    readLatestClipboardText().then(function (pasteText) {
      if (pasteText) {
        insertTextAtCaret(el, pasteText);
        return;
      }

      // 모바일 브라우저가 clipboard.readText()를 차단·빈값 반환한 외부 복사 대비 직접 붙여넣기 대기
      el.focus({ preventScroll: true });
      flashButtonLabel(btn, "직접붙여넣기");
    });
  }

  function handleCutAction(btn) {
    const el = state.activeElement;
    if (!el || !isTextInputElement(el)) return;
    if (el.readOnly || el.disabled) return;

    const start = el.selectionStart || 0;
    const end = el.selectionEnd || 0;
    if (end <= start) return;

    const selectedText = el.value.slice(start, end);
    const before = el.value.slice(0, start);
    const after = el.value.slice(end);

    copyTextToClipboard(selectedText, el).then(function () {
      el.value = before + after;
      el.focus({ preventScroll: true });
      try {
        el.setSelectionRange(start, start);
      } catch (e) {
        // 예외 방어
      }
      state.lastCaretTarget = el;
      state.lastCaretPos = start;

      flashButtonLabel(btn, "잘라냄");
      notifyTextChange(el);
      hideFloatingBar();
    });
  }

  function handleSelectAllAction() {
    const el = state.activeElement;
    if (!el || !isTextInputElement(el)) return;

    const totalLen = el.value.length;
    state.suppressNextSelectionHide = true;
    selectRangeAndShowBar(el, 0, totalLen);
    setTimeout(function () {
      state.suppressNextSelectionHide = false;
    }, 120);
  }

  function estimateSelectionRect(el, start, end) {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    const lineHeight = parseFloat(style.lineHeight) || 20;
    const paddingTop = parseFloat(style.paddingTop) || 8;
    const paddingLeft = parseFloat(style.paddingLeft) || 10;

    if (el.tagName && el.tagName.toUpperCase() === "INPUT") {
      return {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left + paddingLeft,
        right: rect.right
      };
    }

    const textBeforeStart = el.value.slice(0, start);
    const linesBeforeStart = textBeforeStart.split("\n").length - 1;
    const approxTop = rect.top + paddingTop + (linesBeforeStart * lineHeight) - (el.scrollTop || 0);
    const clampedTop = Math.max(rect.top, Math.min(approxTop, rect.bottom - lineHeight));

    const textBeforeEnd = el.value.slice(0, end);
    const linesBeforeEnd = textBeforeEnd.split("\n").length - 1;
    const approxBottom = rect.top + paddingTop + ((linesBeforeEnd + 1) * lineHeight) - (el.scrollTop || 0);
    const clampedBottom = Math.max(clampedTop + lineHeight, Math.min(approxBottom, rect.bottom));

    return {
      top: clampedTop,
      bottom: clampedBottom,
      left: rect.left + paddingLeft,
      right: rect.right
    };
  }

  function positionAndShowFloatingBar(el, allowCollapsedCaret) {
    if (!el || !isTextInputElement(el)) {
      hideFloatingBar();
      return;
    }

    const start = el.selectionStart || 0;
    const end = el.selectionEnd || 0;
    const hasSelection = end > start;

    if (!hasSelection && !allowCollapsedCaret) {
      hideFloatingBar();
      return;
    }

    updateFloatingBarButtons(hasSelection);

    const bar = ensureFloatingBar();
    bar.style.display = "inline-flex";
    bar.style.visibility = "hidden";

    const barRect = bar.getBoundingClientRect();
    const selRect = estimateSelectionRect(el, start, end);
    const viewportW = window.innerWidth || document.documentElement.clientWidth;
    const viewportH = window.innerHeight || document.documentElement.clientHeight;
    const margin = 6;

    let left = selRect.left;
    if (left + barRect.width > viewportW - margin) {
      left = viewportW - barRect.width - margin;
    }
    if (left < margin) {
      left = margin;
    }

    let top = selRect.top - barRect.height - margin;
    if (top < margin) {
      top = selRect.bottom + margin;
    }
    if (top + barRect.height > viewportH - margin) {
      top = Math.max(margin, viewportH - barRect.height - margin);
    }

    bar.style.left = Math.round(left) + "px";
    bar.style.top = Math.round(top) + "px";
    bar.style.visibility = "visible";

    if (hasSelection && typeof state.options.onSelectionChange === "function") {
      state.options.onSelectionChange(el, start, end, el.value.slice(start, end));
    }
  }

  function hideFloatingBar() {
    if (state.floatingBar) {
      state.floatingBar.style.display = "none";
    }
  }

  function scheduleFloatingBarUpdate() {
    if (state.isApplyingProgrammaticSelection) return;
    if (state.hideTimer) {
      clearTimeout(state.hideTimer);
    }
    state.hideTimer = setTimeout(function () {
      if (state.isApplyingProgrammaticSelection) return;
      const active = document.activeElement;
      if (active && isTargetElement(active) && isTextInputElement(active)) {
        state.activeElement = active;
        const start = active.selectionStart || 0;
        const end = active.selectionEnd || 0;
        if (end > start) {
          positionAndShowFloatingBar(active, false);
          return;
        }
      }
      if (!state.suppressNextSelectionHide) {
        hideFloatingBar();
      }
    }, 20);
  }

  function recordCaretForElement(el) {
    if (!el || !isTextInputElement(el)) return;
    if (typeof el.selectionStart === "number" && el.selectionStart === el.selectionEnd) {
      state.lastCaretTarget = el;
      state.lastCaretPos = el.selectionStart;
    }
  }

  function resolveAnchorCaret(el) {
    const len = el.value.length;
    if (len === 0) return 0;

    if (typeof el.selectionStart === "number" && typeof el.selectionEnd === "number") {
      if (el.selectionStart === el.selectionEnd) {
        state.lastCaretTarget = el;
        state.lastCaretPos = el.selectionStart;
        return el.selectionStart;
      }
      if (state.lastCaretTarget === el && state.lastCaretPos >= 0 && state.lastCaretPos <= len) {
        return state.lastCaretPos;
      }
      return Math.max(0, Math.min(el.selectionStart, len));
    }

    if (state.lastCaretTarget === el) {
      return Math.max(0, Math.min(state.lastCaretPos || 0, len));
    }
    return 0;
  }

  // PC 마우스 클릭 처리
  function handleMouseClick(e) {
    if (isRecentTouchEvent()) return;
    if (e.button !== 0) return;

    const target = e.target;
    if (!isTargetElement(target) || !isTextInputElement(target)) {
      if (!target || !target.closest("#" + FLOATING_BAR_ID)) {
        hideFloatingBar();
      }
      return;
    }

    const detail = typeof e.detail === "number" ? e.detail : 1;
    state.activeElement = target;

    if (detail === 1) {
      recordCaretForElement(target);
      if (target.selectionStart === target.selectionEnd) {
        hideFloatingBar();
      } else {
        scheduleFloatingBarUpdate();
      }
      return;
    }

    if (detail === 2) {
      e.preventDefault();
      const pos = resolveAnchorCaret(target);
      const wordRange = findWordRange(target.value, pos);
      selectRangeAndShowBar(target, wordRange.start, wordRange.end);
      return;
    }

    if (detail >= 3) {
      e.preventDefault();
      const pos = resolveAnchorCaret(target);
      const paraRange = findParagraphRange(target.value, pos);
      selectRangeAndShowBar(target, paraRange.start, paraRange.end);
    }
  }

  function handleMouseUp(e) {
    if (isRecentTouchEvent()) return;
    if (e.button !== 0) return;

    const target = e.target;
    if (!isTargetElement(target) || !isTextInputElement(target)) {
      if (!target || !target.closest("#" + FLOATING_BAR_ID)) {
        hideFloatingBar();
      }
      return;
    }

    if ((e.detail || 1) === 1) {
      recordCaretForElement(target);
    }
    if (target.selectionStart !== target.selectionEnd) {
      scheduleFloatingBarUpdate();
    }
  }

  // 모바일 터치 시작: 0.4초 길게 누르기 타이머 시작 및 바깥 탭 닫기
  function handleTouchStart(e) {
    state.lastTouchTime = Date.now();
    state.longPressTriggered = false;
    clearLongPressTimer();

    const target = e.target;
    if (target && target.closest("#" + FLOATING_BAR_ID)) {
      return;
    }

    if (!isTargetElement(target) || !isTextInputElement(target)) {
      hideFloatingBar();
      resetTapCounter();
      return;
    }

    const touch = (e.touches && e.touches[0]) || null;
    state.touchStartX = touch ? touch.clientX : 0;
    state.touchStartY = touch ? touch.clientY : 0;

    // 0.4초 길게 누르면 커서 위치에 '붙여넣기'·'전체선택' 플로팅바 표시
    state.longPressTimer = setTimeout(function () {
      state.longPressTriggered = true;
      state.activeElement = target;
      resetTapCounter();
      target.focus({ preventScroll: true });
      recordCaretForElement(target);
      positionAndShowFloatingBar(target, true);
    }, LONG_PRESS_MS);
  }

  function handleTouchMove(e) {
    if (!state.longPressTimer) return;
    const touch = (e.touches && e.touches[0]) || null;
    if (!touch) return;

    const dx = Math.abs(touch.clientX - state.touchStartX);
    const dy = Math.abs(touch.clientY - state.touchStartY);
    if (dx > MOVE_CANCEL_PX || dy > MOVE_CANCEL_PX) {
      clearLongPressTimer();
    }
  }

  // 모바일 터치 종료: 1탭(순수 커서 이동), 2탭(단어), 3탭(단락)
  function handleTouchEnd(e) {
    state.lastTouchTime = Date.now();
    clearLongPressTimer();

    const target = e.target;
    if (target && target.closest("#" + FLOATING_BAR_ID)) {
      return;
    }

    if (state.longPressTriggered) {
      state.longPressTriggered = false;
      return;
    }

    if (!isTargetElement(target) || !isTextInputElement(target)) {
      hideFloatingBar();
      resetTapCounter();
      return;
    }

    const el = target;
    setTimeout(function () {
      const now = Date.now();
      const sameEl = state.lastTapTarget === el;
      const withinWindow = (now - state.lastTapTime) <= MULTI_TAP_WINDOW_MS;

      if (sameEl && withinWindow) {
        state.tapCount += 1;
      } else {
        state.tapCount = 1;
      }

      state.lastTapTime = now;
      state.lastTapTarget = el;
      state.activeElement = el;
      armTapResetTimer();

      if (state.tapCount === 1) {
        recordCaretForElement(el);
        if (el.selectionStart === el.selectionEnd) {
          hideFloatingBar();
        } else {
          positionAndShowFloatingBar(el, false);
        }
        return;
      }

      const pos = resolveAnchorCaret(el);
      if (state.tapCount === 2) {
        const wordRange = findWordRange(el.value, pos);
        selectRangeAndShowBar(el, wordRange.start, wordRange.end);
        return;
      }

      if (state.tapCount >= 3) {
        const paraRange = findParagraphRange(el.value, pos);
        selectRangeAndShowBar(el, paraRange.start, paraRange.end);
        resetTapCounter();
      }
    }, 25);
  }

  function handleContextMenu(e) {
    const target = e.target;
    if (isTargetElement(target) && isTextInputElement(target)) {
      if (isRecentTouchEvent() || (window.matchMedia && window.matchMedia("(pointer: coarse)").matches)) {
        e.preventDefault();
      }
    }
  }

  function handleMouseDownOutside(e) {
    const target = e.target;
    if (!target || !target.closest("#" + FLOATING_BAR_ID)) {
      if (!isTargetElement(target)) {
        hideFloatingBar();
      }
    }
  }

  function handleInputOrTyping(e) {
    if (isTargetElement(e.target)) {
      hideFloatingBar();
    }
  }

  function handleNativeCopyOrCut(e) {
    const target = e.target;
    if (!isTargetElement(target) || !isTextInputElement(target)) return;
    const start = target.selectionStart || 0;
    const end = target.selectionEnd || 0;
    if (end > start) {
      storeInternalClipboard(target.value.slice(start, end));
    }
  }

  function handleWindowFocusOrVisibility() {
    if (!document.hidden && document.hasFocus()) {
      state.lastExternalFocusTime = Date.now();
    }
  }

  function handleSelectionChange() {
    if (state.isApplyingProgrammaticSelection) return;
    const active = document.activeElement;
    if (!active || !isTargetElement(active) || !isTextInputElement(active)) {
      if (!state.suppressNextSelectionHide) {
        hideFloatingBar();
      }
      return;
    }
    state.activeElement = active;
    if (active.selectionStart !== active.selectionEnd) {
      scheduleFloatingBarUpdate();
    }
  }

  function bindGlobalEvents() {
    if (state.initialized) return;

    injectHelperStyle();

    document.addEventListener("mousedown", handleMouseDownOutside, true);
    document.addEventListener("mouseup", handleMouseUp, true);
    document.addEventListener("click", handleMouseClick, false);
    document.addEventListener("touchstart", handleTouchStart, { capture: true, passive: true });
    document.addEventListener("touchmove", handleTouchMove, { capture: true, passive: true });
    document.addEventListener("touchend", handleTouchEnd, { capture: true, passive: true });
    document.addEventListener("touchcancel", clearLongPressTimer, { capture: true, passive: true });
    document.addEventListener("contextmenu", handleContextMenu, true);
    document.addEventListener("input", handleInputOrTyping, true);
    document.addEventListener("copy", handleNativeCopyOrCut, true);
    document.addEventListener("cut", handleNativeCopyOrCut, true);
    document.addEventListener("selectionchange", handleSelectionChange);
    window.addEventListener("focus", handleWindowFocusOrVisibility);
    document.addEventListener("visibilitychange", handleWindowFocusOrVisibility);
    window.addEventListener("scroll", hideFloatingBar, true);
    window.addEventListener("resize", function () {
      if (state.floatingBar && state.floatingBar.style.display !== "none" && state.activeElement) {
        const hasSel = (state.activeElement.selectionEnd || 0) > (state.activeElement.selectionStart || 0);
        positionAndShowFloatingBar(state.activeElement, !hasSel);
      }
    });

    state.initialized = true;
  }

  function init(customOptions) {
    if (customOptions && typeof customOptions === "object") {
      state.options = Object.assign({}, DEFAULT_OPTIONS, customOptions, {
        labels: Object.assign(
          {},
          DEFAULT_OPTIONS.labels,
          customOptions.labels || {}
        )
      });
    }
    bindGlobalEvents();
    return MouseEditEngine;
  }

  const MouseEditEngine = {
    version: "v1.9",
    init: init,
    hideFloatingBar: hideFloatingBar,
    findWordRange: findWordRange,
    findParagraphRange: findParagraphRange
  };

  global.MouseEditEngine = MouseEditEngine;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      if (!state.initialized) init();
    });
  } else {
    init();
  }
})(window);
