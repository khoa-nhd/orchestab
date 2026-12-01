const TEXT_FIELD = 'input:not([type="checkbox"], [type="file"]), textarea, select, [contenteditable]';

/** Whether a key goes into a field: shortcuts then keep out of it. */
export const isTyping = (e: KeyboardEvent): boolean => e.isComposing || !!(e.target as Element).closest?.(TEXT_FIELD);

/** Whether a menu or a modal dialog, the palette too, is in front of the page. */
export const isOverlayOpen = (): boolean => document.querySelector('[role="menu"], [aria-modal="true"]') !== null;
