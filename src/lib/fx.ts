/**
 * Units of `to` per one unit of `from`, from USD-based `rates`.
 * Returns null when a rate is missing: a wrong valuation is worse than none.
 */
export function getFxRate(from: string, to: string, rates: Record<string, number> | null | undefined): number | null {
  const source = from.trim().toUpperCase();
  const target = to.trim().toUpperCase();
  if (source === target) return 1;
  const sourceRate = source === 'USD' ? 1 : rates?.[source];
  const targetRate = target === 'USD' ? 1 : rates?.[target];
  if (!sourceRate || !targetRate || !(sourceRate > 0) || !(targetRate > 0)) return null;
  return targetRate / sourceRate;
}
