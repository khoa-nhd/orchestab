import { sameValue } from '../../core/commands/board';

const SAVE_AFTER = 400;

/**
 * A value that is edited on the page and kept in the state. From the first edit on the draft is what counts, until the
 * state has it too: what is typed while a save is on its way, or after one that failed, is never replaced. It lives as
 * long as the page, whether or not its widget is shown.
 */
export class Draft<T> {
  private draft: { value: T } | null = null;
  private held = false;
  private edited = false;
  private unsaved = false;
  private onItsWay = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private previous: T | undefined;
  private readonly saving = new Set<Promise<unknown>>();
  private readonly listeners = new Set<() => void>();

  constructor(
    /** The state's value; undefined once its widget is gone. */
    private readonly read: () => T | undefined,
    /** True: the state has it, or is about to. */
    private readonly save: (value: T) => Promise<boolean>,
  ) {
    this.previous = read();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** The draft, if there is one; the same object until it changes. */
  readonly shown = (): { value: T } | null => this.draft;

  /** The draft, or else the state's value. */
  readonly current = (): T | undefined => (this.draft ? this.draft.value : this.read());

  /** Saved after a pause, or at once. */
  readonly change = (next: T, now = false): void => {
    this.edited = true;
    this.unsaved = true;
    this.put({ value: next });
    clearTimeout(this.timer);
    if (now) this.flush();
    else this.timer = setTimeout(this.flush, SAVE_AFTER);
  };

  readonly flush = (): void => {
    clearTimeout(this.timer);
    const sent = this.draft;
    if (!this.unsaved || !sent || this.read() === undefined) return;
    this.unsaved = false;
    this.onItsWay++;
    const saving = this.save(sent.value).then((saved) => {
      this.onItsWay--;
      if (!saved && this.draft === sent) this.unsaved = true; // until the next flush
      else this.settle();
    });
    this.saving.add(saving);
    void saving.finally(() => this.saving.delete(saving)).catch(() => {}); // told where it is awaited
  };

  /** Saves what is unsaved, and waits for every save on its way to be answered. */
  readonly saved = async (): Promise<void> => {
    this.flush();
    await Promise.all([...this.saving]);
  };

  /** Until it is released, the state's value is not shown: for as long as a field has the focus. */
  readonly hold = (): void => {
    this.held = true;
    const value = this.read();
    if (!this.draft && value !== undefined) this.put({ value });
  };

  readonly release = (): void => {
    this.held = false;
    this.flush();
    if (this.draft && !this.edited) this.put(null);
    else this.settle();
  };

  /** To be called whenever the state has changed. */
  stateChanged(): void {
    const value = this.read();
    if (sameValue(value, this.previous)) return;
    this.previous = value;
    this.settle();
    if (this.draft && !this.held && !this.unsaved && this.onItsWay === 0) this.put(null); // changed elsewhere since
  }

  /** Forgets everything: the widget is gone. */
  drop(): void {
    clearTimeout(this.timer);
    this.unsaved = false;
    this.put(null);
  }

  /** The draft has done its work once the state has the same. */
  private settle(): void {
    if (!this.draft || this.unsaved || !sameValue(this.draft.value, this.read())) return;
    this.edited = false;
    if (!this.held) this.put(null);
  }

  private put(draft: { value: T } | null): void {
    if (!draft) this.edited = false;
    if (draft === this.draft) return;
    this.draft = draft;
    for (const listener of [...this.listeners]) listener();
  }
}
