/* ==========================================================================
- mouse_edit.js (v1.12): 모바일 2·3탭 단어·단락 선택 기능을 유지하면서 스크롤·드래그(touchmove) 멀티탭 오인 차단 및 focusout 시 isComposing 안전 초기화 추가
[BOM] index(v7.09) / core.js(v1.02) / sheet.js(v7.00) / api.js(v1.11) / app.js(v7.10) / core.css(v1.02) / style.css(v7.11) / mouse_edit.js(v1.12)
========================================================================== */

(function (global) {
  "use strict";

  window._V_MOUSE_EDIT = "v1.12";

  const MULTI_TAP_WINDOW_MS = 500;
  const TOUCH_GHOST_CLICK_GUARD_MS = 700;
  const TOUCH_MOVE_THRESHOLD_PX = 10;
  const FLOATING_BAR_ID = "mouse-edit-floating-bar";

  const DEFAULT_OPTIONS = {
    selector: "textarea, input[type='text']",
    onTextChange: null,
    onSelectionChange: null,
    labels: {
      copy: "복사",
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
    touchStartedFocused: false,
    touchMoved: false,
    touchStartX: 0,
    touchStartY: 0,
    isComposing: false,
    lastCaretPos: 0,
    lastCaretTarget: null,
    activeElement: null,
    internalClipboard: "",
    floatingBar: null,
    hideTimer: null,
    resetTapTimer: null,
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

  // 터치·모바일 기기 여부 판별 (터치 환경에서는 OS 기본 메뉴와 충돌·권한 팝업을 피하기 위해 커스텀 플로팅바 미표시)
  function isTouchEnvironment() {
    if (isRecentTouchEvent()) return true;
    if (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) {
      return true;
    }
    return false;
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

  function selectRange(el, start, end, showBarOnDesktop) {
    if (!el || !isTextInputElement(el) || state.isComposing) return;
    state.isApplyingProgrammaticSelection = true;
    state.activeElement = el;
    el.focus({ preventScroll: true });
    try {
      el.setSelectionRange(start, end);
    } catch (e) {
      // 일부 input 타입 예외 방어
    }

    if (showBarOnDesktop && !isTouchEnvironment()) {
      positionAndShowFloatingBar(el);
    } else {
      hideFloatingBar();
    }

    requestAnimationFrame(function () {
      if (document.activeElement === el && !state.isComposing) {
        try {
          if (el.selectionStart !== start || el.selectionEnd !== end) {
            el.setSelectionRange(start, end);
          }
        } catch (err) {
          // 예외 방어
        }
        if (showBarOnDesktop && !isTouchEnvironment()) {
          positionAndShowFloatingBar(el);
        } else {
          hideFloatingBar();
        }
      }
      setTimeout(function () {
        state.isApplyingProgrammaticSelection = false;
      }, 30);
    });
  }

  // 클립보드 권한 팝업(clipboard.readText)을 유발하지 않는 쓰기 전용 복사 헬퍼
  function copyTextToClipboard(text, fallbackEl) {
    if (!text) return Promise.resolve(false);
    state.internalClipboard = text;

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
      "word-break: keep-all;"
    ].join(" ");

    const btnStyle = [
      "background: #1e293b;",
      "color: #f8fafc;",
      "border: 1px solid #475569;",
      "border-radius: 4px;",
      "padding: 3px 8px;",
      "font-size: 0.74rem;",
      "font-weight: 700;",
      "line-height: 1.3;",
      "cursor: pointer;",
      "white-space: nowrap;"
    ].join(" ");

    const labels = state.options.labels || DEFAULT_OPTIONS.labels;

    const btnCopy = document.createElement("button");
    btnCopy.type = "button";
    btnCopy.dataset.action = "copy";
    btnCopy.textContent = labels.copy || "복사";
    btnCopy.style.cssText = btnStyle;

    const btnCut = document.createElement("button");
    btnCut.type = "button";
    btnCut.dataset.action = "cut";
    btnCut.textContent = labels.cut || "잘라내기";
    btnCut.style.cssText = btnStyle;

    const btnSelectAll = document.createElement("button");
    btnSelectAll.type = "button";
    btnSelectAll.dataset.action = "selectAll";
    btnSelectAll.textContent = labels.selectAll || "전체선택";
    btnSelectAll.style.cssText = btnStyle;

    [btnCopy, btnCut, btnSelectAll].forEach(function (btn) {
      btn.addEventListener("mousedown", function (e) {
        e.preventDefault();
        e.stopPropagation();
      });
    });

    btnCopy.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      handleCopyAction(btnCopy);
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
    bar.appendChild(btnCut);
    bar.appendChild(btnSelectAll);
    document.body.appendChild(bar);
    state.floatingBar = bar;
    return bar;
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
    selectRange(el, 0, totalLen, true);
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

  function positionAndShowFloatingBar(el) {
    if (isTouchEnvironment()) {
      hideFloatingBar();
      return;
    }

    if (!el || !isTextInputElement(el)) {
      hideFloatingBar();
      return;
    }

    const start = el.selectionStart || 0;
    const end = el.selectionEnd || 0;
    if (end <= start) {
      hideFloatingBar();
      return;
    }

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

    if (typeof state.options.onSelectionChange === "function") {
      state.options.onSelectionChange(el, start, end, el.value.slice(start, end));
    }
  }

  function hideFloatingBar() {
    if (state.floatingBar) {
      state.floatingBar.style.display = "none";
    }
  }

  function scheduleFloatingBarUpdate() {
    if (state.isApplyingProgrammaticSelection || state.isComposing) return;
    if (state.hideTimer) {
      clearTimeout(state.hideTimer);
    }
    state.hideTimer = setTimeout(function () {
      if (state.isApplyingProgrammaticSelection || state.isComposing) return;
      if (isTouchEnvironment()) {
        hideFloatingBar();
        return;
      }
      const active = document.activeElement;
      if (active && isTargetElement(active) && isTextInputElement(active)) {
        state.activeElement = active;
        const start = active.selectionStart || 0;
        const end = active.selectionEnd || 0;
        if (end > start) {
          positionAndShowFloatingBar(active);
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
      selectRange(target, wordRange.start, wordRange.end, true);
      return;
    }

    if (detail >= 3) {
      e.preventDefault();
      const pos = resolveAnchorCaret(target);
      const paraRange = findParagraphRange(target.value, pos);
      selectRange(target, paraRange.start, paraRange.end, true);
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

  function handleTouchStart(e) {
    state.lastTouchTime = Date.now();
    hideFloatingBar();

    const touch = e.touches && e.touches[0];
    state.touchStartX = touch ? touch.clientX : 0;
    state.touchStartY = touch ? touch.clientY : 0;
    state.touchMoved = false;

    const target = e.target;
    state.touchStartedFocused = Boolean(
      target &&
      isTargetElement(target) &&
      isTextInputElement(target) &&
      document.activeElement === target
    );
  }

  function handleTouchMove(e) {
    if (state.touchMoved) return;
    const touch = e.touches && e.touches[0];
    if (!touch) return;

    const dx = Math.abs(touch.clientX - state.touchStartX);
    const dy = Math.abs(touch.clientY - state.touchStartY);
    if (dx > TOUCH_MOVE_THRESHOLD_PX || dy > TOUCH_MOVE_THRESHOLD_PX) {
      state.touchMoved = true;
      resetTapCounter();
    }
  }

  // 모바일 터치: 미포커스 첫 탭과 스크롤·드래그 동작은 OS 기본 처리에 위임하고, 포커스된 상태의 2탭(단어)·3탭(단락) 선택만 수행
  function handleTouchEnd(e) {
    state.lastTouchTime = Date.now();
    hideFloatingBar();

    if (state.touchMoved || state.isComposing) {
      resetTapCounter();
      return;
    }

    const target = e.target;
    if (!isTargetElement(target) || !isTextInputElement(target)) {
      resetTapCounter();
      return;
    }

    // 포커스가 없던 입력창을 처음 탭한 경우 멀티탭/선택 개입 완전 생략 (가상 키보드 1탭 즉시 팝업 보장)
    if (!state.touchStartedFocused) {
      resetTapCounter();
      state.activeElement = target;
      return;
    }

    const el = target;
    setTimeout(function () {
      if (state.touchMoved || state.isComposing || document.activeElement !== el) return;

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
        return;
      }

      const pos = resolveAnchorCaret(el);
      if (state.tapCount === 2) {
        const wordRange = findWordRange(el.value, pos);
        selectRange(el, wordRange.start, wordRange.end, false);
        return;
      }

      if (state.tapCount >= 3) {
        const paraRange = findParagraphRange(el.value, pos);
        selectRange(el, paraRange.start, paraRange.end, false);
        resetTapCounter();
      }
    }, 25);
  }

  function handleMouseDownOutside(e) {
    const target = e.target;
    if (!target || !target.closest("#" + FLOATING_BAR_ID)) {
      if (!isTargetElement(target)) {
        hideFloatingBar();
      }
    }
  }

  function handleSelectionChange() {
    if (state.isApplyingProgrammaticSelection || state.isComposing) return;
    if (isTouchEnvironment()) {
      hideFloatingBar();
      return;
    }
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

  function handleCompositionStart() {
    state.isComposing = true;
    resetTapCounter();
    hideFloatingBar();
  }

  function handleCompositionEnd() {
    state.isComposing = false;
  }

  function handleFocusOut() {
    state.isComposing = false;
    resetTapCounter();
  }

  function bindGlobalEvents() {
    if (state.initialized) return;

    document.addEventListener("mousedown", handleMouseDownOutside, true);
    document.addEventListener("mouseup", handleMouseUp, true);
    document.addEventListener("click", handleMouseClick, false);
    document.addEventListener("touchstart", handleTouchStart, { capture: true, passive: true });
    document.addEventListener("touchmove", handleTouchMove, { capture: true, passive: true });
    document.addEventListener("touchend", handleTouchEnd, { capture: true, passive: true });
    document.addEventListener("compositionstart", handleCompositionStart, true);
    document.addEventListener("compositionend", handleCompositionEnd, true);
    document.addEventListener("focusout", handleFocusOut, true);
    document.addEventListener("selectionchange", handleSelectionChange);
    document.addEventListener("keyup", scheduleFloatingBarUpdate);
    window.addEventListener("scroll", hideFloatingBar, true);
    window.addEventListener("resize", function () {
      if (isTouchEnvironment()) {
        hideFloatingBar();
      } else if (state.floatingBar && state.floatingBar.style.display !== "none" && state.activeElement) {
        positionAndShowFloatingBar(state.activeElement);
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
    version: "v1.12",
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
