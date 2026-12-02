const commonUnits = new Map<string, readonly [string, string]>(
  ([['piece', 'pieces'], ['unit', 'units'], ['box', 'boxes'], ['set', 'sets']] as const).flatMap(([singular, plural]) => [
    [singular, [singular, plural]], [plural, [singular, plural]]
  ])
);

export function formatStockQuantity(quantity: number, unit = 'unit'): string {
  const displayUnit = commonUnits.get(unit.toLowerCase())?.[quantity === 1 ? 0 : 1] ?? unit;
  return `${quantity.toLocaleString('en-IN')} ${displayUnit}`;
}
