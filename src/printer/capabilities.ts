export function printerCapabilities(model?: string) {
  const a1 = model === 'A1' || model === 'A1 Mini';
  return {
    chamberTemperature: !a1,
    auxiliaryFan: !a1,
    chamberFan: !a1,
  };
}
