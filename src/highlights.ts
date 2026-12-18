export type HighlightRange = {
  id: string;
  startOffset: number;
  endOffset: number;
  color: string;
};

export function highlightAnchorId(sourceId: string, highlightId: string) {
  return `highlight-${sourceId}-${highlightId}`;
}

export function highlightCardId(sourceId: string, highlightId: string) {
  return `highlight-card-${sourceId}-${highlightId}`;
}

export function highlightSegments(text: string, startOffset: number, highlights: readonly HighlightRange[], activeId: string | null) {
  const endOffset = startOffset + text.length;
  const intersecting = highlights.filter(highlight => highlight.startOffset < endOffset && highlight.endOffset > startOffset);
  const bounds = [...new Set([startOffset, endOffset, ...intersecting.flatMap(highlight => [
    Math.max(startOffset, highlight.startOffset), Math.min(endOffset, highlight.endOffset),
  ])])].sort((a, b) => a - b);

  return bounds.slice(0, -1).map((start, index) => {
    const end = bounds[index + 1];
    const covering = intersecting.filter(highlight => highlight.startOffset <= start && highlight.endOffset >= end);
    return {
      start,
      text: text.slice(start - startOffset, end - startOffset),
      highlight: covering.find(highlight => highlight.id === activeId) ?? covering[0],
    };
  });
}

// Scroll only the panel's own containers; the toolbar and the other panel stay in place.
export function centerHighlight(element: HTMLElement, panel: HTMLElement) {
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
  const target = element.getBoundingClientRect();
  let displacement = 0;
  for (let container = element.parentElement; container; container = container.parentElement) {
    const { overflowY } = window.getComputedStyle(container);
    if (/auto|scroll/.test(overflowY) && container.scrollHeight > container.clientHeight) {
      const viewport = container.getBoundingClientRect();
      const top = Math.max(0, Math.min(container.scrollHeight - container.clientHeight,
        container.scrollTop + target.top - displacement - viewport.top - container.clientTop - (container.clientHeight - target.height) / 2));
      displacement += top - container.scrollTop;
      container.scrollTo({ top, behavior });
    }
    if (container === panel) break;
  }
}
