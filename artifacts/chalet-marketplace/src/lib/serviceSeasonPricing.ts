import { fromAr } from "./utils";

export const RULE_LABELS = {
  price: "سعر مخصص",
  increase_percent: "زيادة بنسبة ٪",
  decrease_percent: "خصم بنسبة ٪",
  increase_amount: "زيادة بمبلغ",
  decrease_amount: "خصم بمبلغ",
} as const;
export type RuleType = keyof typeof RULE_LABELS;
export type SeasonRule = { type: RuleType; value: number };
export type SeasonPricing = { items: Record<string, SeasonRule> };

export function parseRule(type: RuleType, text: string): SeasonRule | null {
  const clean = fromAr(text).trim();
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(clean) || Number(clean) <= 0) return null;
  return { type, value: Number(clean) };
}

/** Same rounding as the server, which remains authoritative. */
export function previewPrice(base: number, rule: SeasonRule): number {
  const cents = Math.round(base * 100), value = Math.round(rule.value * 100);
  const result = rule.type === "price" ? value
    : rule.type === "increase_amount" ? cents + value
    : rule.type === "decrease_amount" ? cents - value
    : Math.round(cents * (1 + (rule.type === "increase_percent" ? rule.value : -rule.value) / 100));
  return result / 100;
}
