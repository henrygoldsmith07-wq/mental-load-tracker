/**
 * Local category inference for captured items.
 *
 * Noticed never asks the person capturing to categorize — capture stays one
 * field. Instead, a household-relevant label is inferred from the item's own
 * words, entirely on-device: pure string matching, no network, no model, no
 * persistence beyond the item text itself. When nothing matches confidently,
 * the item simply carries no category.
 *
 * Kept free of I/O so `node --test` can exercise inference directly.
 */

/**
 * Ordered most-specific first; the first matching category wins, so broad
 * household words cannot swallow specific ones ("school trip form" is school,
 * not paperwork, even though it contains "form").
 */
const CATEGORIES = [
  {
    id: "school",
    label: "School & kids",
    pattern:
      /\b(?:schools?|permission slips?|teachers?|homework|nursery|daycare|childcare|childminder|uniforms?|sports day|parents'? evenings?|spellings?|reading books?|packed lunches?|playdates?|trips?)\b/i,
  },
  {
    id: "health",
    label: "Health",
    pattern:
      /\b(?:doctors?|gp|dentists?|dental|prescriptions?|pharmac(?:y|ies)|chemists?|vaccin\w*|jabs?|medications?|medicines?|opticians?|hospital|inhalers?|plasters?|therap\w*)\b/i,
  },
  {
    id: "pets",
    label: "Pets",
    pattern:
      /\b(?:vets?|flea treatments?|worming|groomers?|pet ?sitters?|pet food)\b/i,
  },
  {
    id: "paperwork",
    label: "Paperwork & admin",
    pattern:
      /\b(?:forms?|sign(?:ed|ing|ature)?s?|passports?|licen[cs]es?|insurance|bills?|tax(?:es)?|banks?|mortgages?|renewals?|renew\w*|bookings?|appointments?|permits?|council|landlords?|contracts?|deadlines?|invoices?|payslips?|visas?|certificates?|MOTs?)\b/i,
  },
  {
    id: "meals",
    label: "Meals & cooking",
    pattern:
      /\b(?:meals?|meal ?plans?|meal ?planning|dinners?|suppers?|menus?|lunch(?:es)?|cooks?|cooking|batch ?cook\w*)\b/i,
  },
  {
    id: "shopping",
    label: "Shopping",
    pattern:
      /\b(?:buy|buys|buying|orders?|ordered|groceries|shopp?(?:ing|ed)?|restocks?|restocking|out of|milk|bread|nappies|detergent|toothpaste|toilet rolls?|toilet paper)\b/i,
  },
  {
    id: "home",
    label: "Home",
    pattern:
      /\b(?:bins?|recycling|laundry|washing machines?|tumble dryers?|dishwashers?|hoover\w*|vacuums?|boilers?|heating|radiators?|lightbulbs?|smoke alarms?|batteries|gutters?|gardens?|lawns?|weeds?|mo[u]ld|damp|leaks?|drips?|filters?|doorbells?|locksmiths?|furniture|declutter\w*|ironing|bedding|towels?)\b/i,
  },
];

/**
 * Infer a category label from free-form capture text.
 *
 * @param {string} text
 * @returns {{ id: string, label: string } | null} the matched category, or
 *   null when no keyword matches — absence is honest, never a guess.
 */
export function inferCategory(text) {
  const value = String(text ?? "");
  for (const category of CATEGORIES) {
    if (category.pattern.test(value)) {
      return { id: category.id, label: category.label };
    }
  }
  return null;
}
