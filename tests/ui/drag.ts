import { act, fireEvent, screen } from '@testing-library/react';

export const pointer = { button: 0, isPrimary: true, pointerId: 1 };
export const card = () => screen.queryByTestId('drag-card');

/** Presses on an element and moves beyond the 6 px. */
export async function pick(source: Element) {
  fireEvent.pointerDown(source, { ...pointer, clientX: 10, clientY: 10 });
  fireEvent.pointerMove(document, { ...pointer, clientX: 30, clientY: 10 });
  await act(async () => {});
}

/** jsdom has no layout: what lies under the pointer is said here. */
export async function moveTo(element: Element | null) {
  document.elementFromPoint = () => element;
  fireEvent.pointerMove(document, { ...pointer, clientX: 40, clientY: 10 });
  await act(async () => {});
}

export async function release() {
  fireEvent.pointerUp(document, { ...pointer, clientX: 40, clientY: 10 });
  await act(async () => {});
}

/** For afterEach: waits until the sensor stops swallowing clicks. */
export async function settleDrag() {
  delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  await new Promise((resolve) => { setTimeout(resolve, 60); });
}
