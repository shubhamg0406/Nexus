const CRA = 'https://www.canada.ca/en/revenue-agency/services';
const TOPICS = `${CRA}/tax/individuals/topics`;
const LINE_12700 = `${TOPICS}/about-your-tax-return/tax-return/completing-a-tax-return/personal-income/line-12700-capital-gains`;

/** The pages behind each rule. docs/average-cost.md says which rule is on which. */
export const RULES = {
  guide: `${CRA}/forms-publications/publications/t4037/capital-gains.html`,
  losses: `${LINE_12700}/capital-losses-deductions.html`,
  funds: `${LINE_12700}/completing-schedule-3/tax-treatment-mutual-funds.html`,
  superficial: `${CRA}/forms-publications/publications/it456r/archived-capital-property-some-adjustments-cost-base.html`,
  slips: `${CRA}/forms-publications/publications/t4091/t5008-guide-return-securities-transactions.html`,
  rates: 'https://www.bankofcanada.ca/rates/exchange/daily-exchange-rates/',
};
