import { createDemoController, type DemoPrinterState } from '../printer/demo';
import type { createPrinterController } from './controller';

type Controller = ReturnType<typeof createPrinterController>;
export type AppPrinterState = DemoPrinterState & { setDemoEnabled(enabled: boolean): void };

/** Only the selected controller runs; old actions stay bound to their disposed controller. */
export function createModeController({
  createLiveController,
  initialDemo = false,
  initialForeground = true,
  onModeChange,
}: {
  createLiveController(): Controller;
  initialDemo?: boolean;
  initialForeground?: boolean;
  onModeChange?(demo: boolean): void;
}) {
  let demo = initialDemo;
  let foreground = initialForeground;
  let live: Controller | undefined;
  function makeController(): Controller {
    if (demo) return createDemoController({ initialForeground: foreground });
    live ??= createLiveController();
    return live;
  }
  let controller = makeController();
  let active = false;
  const listeners = new Set<() => void>();
  let snapshot: AppPrinterState;
  function publish() {
    snapshot = { ...controller.getSnapshot(), setDemoEnabled };
    listeners.forEach((listener) => listener());
  }
  let unsubscribe = controller.subscribe(publish);
  function setDemoEnabled(enabled: boolean) {
    if (!active || demo === enabled) return;
    unsubscribe();
    controller.dispose();
    demo = enabled;
    onModeChange?.(demo);
    controller = makeController();
    unsubscribe = controller.subscribe(publish);
    publish();
    // Apply foreground after start: the base controller ignores changes while inactive.
    void controller.start();
    controller.setForeground(foreground);
  }
  publish();
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start() {
      active = true;
      onModeChange?.(demo);
      const started = controller.start();
      controller.setForeground(foreground);
      return started;
    },
    setForeground(value: boolean) {
      foreground = value;
      controller.setForeground(value);
    },
    tick(time?: number) {
      controller.tick(time);
    },
    dispose() {
      active = false;
      controller.dispose();
    },
  };
}
