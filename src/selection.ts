// Keep IDs as strings until validation to avoid rounding and exponential notation.
export function extractId(text: string): string | null {
  if (text.length > 1024) return null;
  const digits = text
    .replace(/[０-９]/g, (digit) => String(digit.charCodeAt(0) - 0xff10))
    .replace(/\D/g, '')
    .replace(/^0+/, '');
  return digits && digits.length <= 9 ? digits : null;
}

export interface SelectionAnchor {
  range: Range;
  rect: DOMRect;
  originX: number;
  originY: number;
}

export function selectedId() {
  const selected = window.getSelection();
  if (!selected?.rangeCount || selected.isCollapsed) return null;
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    (active.isContentEditable || active.matches('input, textarea, [role="textbox"]'))
  )
    return null;
  const range = selected.getRangeAt(0);
  const id = extractId(selected.toString());
  if (!id) return null;
  const rect = range.getBoundingClientRect();
  if (!rect.width && !rect.height) return null;
  return { id, anchor: { range, rect, originX: window.scrollX, originY: window.scrollY } };
}

const translationSelector = '.nbnhhsh-box.nbnhhsh-box-pop';

// nbnhhsh 0.15 attaches a Vue v-if root to body, then resizes it as translations
// arrive. Watch only that root and direct insertions/removals while rt18 is open.
export function watchTranslations(reposition: () => void, signal: AbortSignal) {
  let box = document.querySelector(translationSelector);
  const sizes = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(reposition) : null;
  if (box) sizes?.observe(box);
  const changes = new MutationObserver((records) => {
    if (box?.isConnected) return;
    if (box) {
      sizes?.unobserve(box);
      box = null;
      reposition();
    }
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node instanceof Element && node.isConnected && node.matches(translationSelector)) {
          box = node;
          sizes?.observe(box);
          reposition();
          return;
        }
      }
    }
  });
  changes.observe(document.body, { childList: true });
  signal.addEventListener(
    'abort',
    () => {
      sizes?.disconnect();
      changes.disconnect();
    },
    { once: true },
  );
  return () => box?.getBoundingClientRect();
}

export function placePopup(popup: HTMLElement, anchor: SelectionAnchor, translation?: DOMRect) {
  // Fit against the viewport where the selection was made. Late responses must
  // not pull a scrolled-away popup back into the current viewport.
  const { rect, range } = anchor;
  const live = range.getBoundingClientRect();
  if (live.width || live.height) {
    // Track reflow and inner scroll containers. If a feed recycles the node,
    // keep its last document position.
    anchor.originX = window.scrollX + live.left - rect.left;
    anchor.originY = window.scrollY + live.top - rect.top;
    rect.height = live.height;
  }
  const { originX, originY } = anchor;
  const other =
    translation &&
    new DOMRect(
      translation.left + window.scrollX - originX,
      translation.top + window.scrollY - originY,
      translation.width,
      translation.height,
    );

  // Removing a temporary height limit to measure the natural size also resets
  // scrollTop. Restore the reading position once we know the available space.
  const scrollTop = popup.style.maxHeight ? popup.scrollTop : 0;
  popup.style.maxHeight = '';
  const width = document.documentElement.clientWidth;
  const height = document.documentElement.clientHeight;
  const margin = 8;
  const w = popup.offsetWidth;
  const h = popup.offsetHeight;
  let left = Math.max(margin, Math.min(rect.left, width - w - margin));
  const below = rect.bottom + 10;
  const above = rect.top - 10;
  let top = below + h <= height - margin || height - below >= above ? below : above - h;
  top = Math.max(margin, Math.min(top, height - h - margin));

  if (
    other?.height &&
    other.right > left &&
    other.left < left + w &&
    other.bottom > top &&
    other.top < top + h
  ) {
    const bottomStart = Math.max(below, other.bottom + margin);
    const topEnd = Math.min(above, other.top - margin);
    const bottomSpace = height - margin - bottomStart;
    const topSpace = topEnd - margin;
    if (bottomSpace >= h) top = bottomStart;
    else if (topSpace >= h) top = topEnd - h;
    else if (other.right + w + 2 * margin <= width) left = other.right + margin;
    else if (other.left >= w + 2 * margin) left = other.left - w - margin;
    else {
      // On a narrow screen keep the two panels separate and scroll only rt18.
      const space = Math.floor(Math.max(topSpace, bottomSpace));
      if (space >= 64) {
        const styles = getComputedStyle(popup);
        const paddingAndBorder =
          h - popup.clientHeight + parseFloat(styles.paddingTop) + parseFloat(styles.paddingBottom);
        popup.style.maxHeight = `${space - paddingAndBorder}px`;
        top = bottomSpace >= topSpace ? bottomStart : margin;
      }
    }
  }
  popup.style.left = `${Math.round(originX + left)}px`;
  popup.style.top = `${Math.round(originY + top)}px`;
  if (scrollTop) popup.scrollTop = scrollTop;
}
