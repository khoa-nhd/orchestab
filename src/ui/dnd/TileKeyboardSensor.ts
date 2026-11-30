import { KeyboardSensor, type KeyboardSensorOptions, type KeyboardSensorProps, type Sensor, type SensorInstance } from '@dnd-kit/core';

/** dnd-kit's own methods, which its types keep to itself. */
const Base = KeyboardSensor as unknown as {
  new (props: KeyboardSensorProps): SensorInstance & {
    handleStart(): void; handleKeyDown(e: KeyboardEvent): void; handleCancel(e: Event): void; detach(): void;
  };
  activators: typeof KeyboardSensor.activators;
};

/**
 * dnd-kit's keyboard sensor, with two differences. It does not scroll: the controller does, to the place it goes to. And
 * it listens at once, where dnd-kit's waits for a timer: an Enter that is faster would open the tab, and after an Escape
 * that is faster the sensor would go on listening for ever.
 */
export class TileKeyboardSensor extends Base {
  declare private listening: AbortController | undefined; // set while the constructor runs: a field would be reset after it

  constructor(props: KeyboardSensorProps) {
    super({ ...props, context: { get current() { return { ...props.context.current, scrollableAncestors: [] }; } } });
  }

  /** Called by the constructor of dnd-kit's. */
  attach(): void {
    const listening = new AbortController();
    const { signal } = listening;
    this.handleStart();
    window.addEventListener('resize', (e) => this.handleCancel(e), { signal });
    window.addEventListener('visibilitychange', (e) => this.handleCancel(e), { signal });
    window.addEventListener('keydown', (e) => {
      e.stopPropagation(); // the tile has keys of its own
      this.handleKeyDown(e);
    }, { signal, capture: true });
    this.listening = listening;
  }

  override detach(): void {
    this.listening?.abort();
  }
}

export const tileKeyboardSensor = TileKeyboardSensor as unknown as Sensor<KeyboardSensorOptions>;
