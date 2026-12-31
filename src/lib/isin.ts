/** An Indian ISIN says what it is: `INF` is a fund, `INE` a company, whose next number tells shares from debt. */
export function kindOf(isin: string): 'stock' | 'fund' | 'bond' {
  if (isin.startsWith('INF')) return 'fund';
  if (isin.startsWith('IN9')) return 'stock';
  return isin.startsWith('INE') && ['01', '03', '04', '13', '20'].includes(isin.slice(7, 9)) ? 'stock' : 'bond';
}

export const isIndianStock = (isin: string) => /^IN[A-Z0-9]{9}\d$/.test(isin) && kindOf(isin) === 'stock';
