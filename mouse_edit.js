/* ==========================================================================
- mouse_edit.js (v1.1): 첫 클릭에서 clickCount가 1이 아니라 2로 시작되거나 기존 선택 영역이 남아 오동작하던 문제 수정 — 실제 클릭/탭 횟수(1회: 커서 이동/블록 선택, 2회: 한 단어 선택, 3회: 엔터 구분 한 단락 선택)와 MULTI_CLICK_WINDOW_MS 창별 클릭 카운트 분리 및 index.html BOM 동기화
[BOM] index(v7.07) / core.js(v1.02) / sheet.js(v7.00) / api.js(v1.10) / app.js(v7.04) / core.css(v1.02) / style.css(v7.11) / mouse_edit.js(v1.1)
========================================================================== */

(function (global) {
  "use strict";

  window._V_MOUSE_EDIT = "v1.1";

  const MULTI_CLICK_WINDOW_MS = 450;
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
    clickCount: 0,
    lastClickTime: 0,
    lastTarget: null,
    lastInputMode: null,
    activeElement: null,
    floatingBar: null,
    hideTimer: null,
    resetCountTimer: null,
    suppressNextSelectionHide: false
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

  function resetClickCounter() {
    state.clickCount = 0;
    state.lastClickTime = 0;
    state.lastTarget = null;
    if (state.resetCountTimer) {
      clearTimeout(state.resetCountTimer);
      state.resetCountTimer = null;
    }
  }

  function armClickResetTimer() {
    if (state.resetCountTimer) {
      clearTimeout(state.resetCountTimer);
    }
    state.resetCountTimer = setTimeout(function () {
      resetClickCounter();
    }, MULTI_CLICK_WINDOW_MS);
  }

  function applySelectionRange(el, start, end) {
    if (!el || !isTextInputElement(el)) return;
    el.focus({ preventScroll: true });
    try {
      el.setSelectionRange(start, end);
    } catch (e) {
      // 일부 input 타입 예외 방어
    }
    state.activeElement = el;
    scheduleFloatingBarUpdate();
  }

  function copyTextToClipboard(text, fallbackEl) {
    if (!text) return Promise.resolve(false);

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
      btn.addEventListener("touchstart", function (e) {
        e.stopPropagation();
      }, { passive: true });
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
      handleSelectAllAction(btnSelectAll);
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
      if (ok) {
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
    applySelectionRange(el, 0, totalLen);
    setTimeout(function () {
      state.suppressNextSelectionHide = false;
    }, 100);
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
    if (state.hideTimer) {
      clearTimeout(state.hideTimer);
    }
    state.hideTimer = setTimeout(function () {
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
    }, 10);
  }

  function getCaretIndexFromPoint(el, clientX, clientY) {
    if (!el || !isTextInputElement(el)) return 0;

    if (typeof el.selectionStart === "number" && typeof el.selectionEnd === "number") {
      if (document.activeElement === el) {
        return el.selectionStart;
      }
    }

    if (typeof clientX === "number" && typeof clientY === "number") {
      if (document.caretRangeFromPoint) {
        const r = document.caretRangeFromPoint(clientX, clientY);
        if (r && typeof r.startOffset === "number") {
          return Math.min(r.startOffset, el.value.length);
        }
      } else if (document.caretPositionFromPoint) {
        const pos = document.caretPositionFromPoint(clientX, clientY);
        if (pos && typeof pos.offset === "number") {
          return Math.min(pos.offset, el.value.length);
        }
      }
    }

    return el.selectionStart || 0;
  }

  function registerPointerPress(el, clientX, clientY, inputMode) {
    const now = Date.now();
    const isSameEl = state.lastTarget === el;
    const isSameMode = state.lastInputMode === inputMode;
    const withinWindow = (now - state.lastClickTime) <= MULTI_CLICK_WINDOW_MS;

    if (isSameEl && isSameMode && withinWindow) {
      state.clickCount += 1;
    } else {
      state.clickCount = 1;
    }

    state.lastClickTime = now;
    state.lastTarget = el;
    state.lastInputMode = inputMode;
    state.activeElement = el;
    armClickResetTimer();

    if (state.clickCount === 1) {
      // 1회 클릭/탭: 커서 이동 또는 드래그 블록 선택 등 기본 동작 유지
      return 1;
    }

    if (state.clickCount === 2) {
      // 2회 클릭/탭: 스페이스 또는 기호로 구분되는 한 단어 선택
      const caretPos = getCaretIndexFromPoint(el, clientX, clientY);
      const range = findWordRange(el.value, caretPos);
      applySelectionRange(el, range.start, range.end);
      return 2;
    }

    // 3회 이상 클릭/탭: 엔터(\n)로 구분되는 한 단락 전체 선택
    const caretPos = getCaretIndexFromPoint(el, clientX, clientY);
    const range = findParagraphRange(el.value, caretPos);
    applySelectionRange(el, range.start, range.end);
    resetClickCounter();
    return 3;
  }

  function handleMouseDown(e) {
    if (e.button !== 0) return;
    const target = e.target;
    if (!isTargetElement(target) || !isTextInputElement(target)) {
      if (!target || !target.closest("#" + FLOATING_BAR_ID)) {
        hideFloatingBar();
      }
      resetClickCounter();
      return;
    }

    const count = registerPointerPress(target, e.clientX, e.clientY, "mouse");
    if (count === 2 || count === 3) {
      e.preventDefault();
      const el = target;
      const expectedStart = el.selectionStart;
      const expectedEnd = el.selectionEnd;
      setTimeout(function () {
        if (document.activeElement === el && (el.selectionStart !== expectedStart || el.selectionEnd !== expectedEnd)) {
          try {
            el.setSelectionRange(expectedStart, expectedEnd);
          } catch (err) {
            // 예외 방어
          }
          positionAndShowFloatingBar(el);
        }
      }, 0);
    }
  }

  function handleTouchEnd(e) {
    const target = e.target;
    if (!isTargetElement(target) || !isTextInputElement(target)) return;

    const touch = (e.changedTouches && e.changedTouches[0]) || null;
    const cx = touch ? touch.clientX : null;
    const cy = touch ? touch.clientY : null;

    const el = target;
    setTimeout(function () {
      const count = registerPointerPress(el, cx, cy, "touch");
      if (count === 2 || count === 3) {
        const s = el.selectionStart;
        const ePos = el.selectionEnd;
        setTimeout(function () {
          if (document.activeElement === el) {
            try {
              el.setSelectionRange(s, ePos);
            } catch (err) {
              // 예외 방어
            }
            positionAndShowFloatingBar(el);
          }
        }, 20);
      } else {
        scheduleFloatingBarUpdate();
      }
    }, 10);
  }

  function handleSelectionChange() {
    const active = document.activeElement;
    if (!active || !isTargetElement(active) || !isTextInputElement(active)) {
      if (!state.suppressNextSelectionHide) {
        hideFloatingBar();
      }
      return;
    }
    state.activeElement = active;
    scheduleFloatingBarUpdate();
  }

  function bindGlobalEvents() {
    if (state.initialized) return;

    document.addEventListener("mousedown", handleMouseDown, true);
    document.addEventListener("mouseup", scheduleFloatingBarUpdate, true);
    document.addEventListener("touchend", handleTouchEnd, { capture: true, passive: true });
    document.addEventListener("selectionchange", handleSelectionChange);
    document.addEventListener("keyup", scheduleFloatingBarUpdate);
    window.addEventListener("scroll", hideFloatingBar, true);
    window.addEventListener("resize", function () {
      if (state.floatingBar && state.floatingBar.style.display !== "none" && state.activeElement) {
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
    version: "v1.1",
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
