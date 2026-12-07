interface BackgroundRegistration {
  isRegistered(): Promise<boolean>;
  getInterval(): Promise<number | undefined>;
  register(minimumInterval: number): Promise<void>;
  unregister(): Promise<void>;
}

/** Expo's register call ignores new options for an already registered task. */
export async function reconcileBackgroundRegistration(
  api: BackgroundRegistration,
  requestedInterval?: number,
) {
  const interval = requestedInterval === undefined ? undefined : Math.max(15, requestedInterval);
  const registered = await api.isRegistered();
  if (registered && (interval === undefined || (await api.getInterval()) !== interval))
    await api.unregister();
  else if (registered) return;
  if (interval !== undefined) await api.register(interval);
}
