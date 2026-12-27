import type { DietType, DishRow, RestaurantRow } from '../db/schema.js';
import { CONFIG } from '../config.js';

export interface GuardrailErrorPayload {
  code:
    | 'ALLERGEN_BLOCKED'
    | 'DIET_BLOCKED'
    | 'RESTAURANT_CLOSED'
    | 'HIGH_VALUE_CONFIRMATION_REQUIRED'
    | 'CONFIRMATION_INVALID'
    | 'CONFIRMATION_EXPIRED'
    | 'CONFIRMATION_ALREADY_USED'
    | 'CART_CHANGED_AFTER_PREVIEW'
    | 'CART_EMPTY'
    | 'NOT_FOUND'
    | 'UNAUTHORIZED'
    | 'ORDER_CANNOT_CANCEL';
  message: string;
  details?: Record<string, unknown>;
}

export class GuardrailError extends Error {
  public readonly code: GuardrailErrorPayload['code'];
  public readonly statusCode: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: GuardrailErrorPayload['code'],
    message: string,
    statusCode = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'GuardrailError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }

  toJSON(): GuardrailErrorPayload {
    return {
      code: this.code,
      message: this.message,
      ...(this.details ? { details: this.details } : {}),
    };
  }
}

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  tree_nut: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  nut: 'tree_nut',
  nuts: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  walnut: 'tree_nut',
  pistachio: 'tree_nut',
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  ghee: 'dairy',
  butter: 'dairy',
  paneer: 'dairy',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  seafood: 'shellfish',
  egg: 'egg',
  eggs: 'egg',
  gluten: 'gluten',
  wheat: 'gluten',
  soy: 'soy',
  soya: 'soy',
  tofu: 'soy',
};

const NAME_KEYWORD_ALLERGEN_CHECKS: Record<string, RegExp> = {
  shellfish: /\b(prawn|prawns|shrimp|crab|lobster|shellfish|squid|calamari)\b/i,
  egg: /\b(egg|eggs|omelette|omelet|anda|bhurji)\b/i,
  peanut: /\b(peanut|peanuts|groundnut|groundnuts|moongphali)\b/i,
  tree_nut: /\b(almond|almonds|cashew|cashews|walnut|walnuts|pistachio|kaju|badam)\b/i,
  dairy: /\b(paneer|cheese|butter|ghee|cream|malai|kheer|rasmalai|lassi|milk|curd|dahi|rabri|gulab jamun|ice cream)\b/i,
  soy: /\b(soy|soya|tofu|manchurian)\b/i,
};

export function normalizeAllergen(value: string): string {
  const clean = value.trim().toLowerCase().replace(/[-]+/g, ' ');
  return ALLERGEN_ALIASES[clean] ?? clean.replace(/\s+/g, '_');
}

export function normalizeAllergens(values: string[] | undefined | null): string[] {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.map(normalizeAllergen).filter(Boolean))];
}

export function normalizeDiet(value: string | undefined | null): DietType {
  const clean = (value ?? 'veg').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (clean === 'jain') return 'jain';
  if (clean === 'eggetarian' || clean === 'egg' || clean === 'eggitarian') return 'eggetarian';
  if (clean === 'nonveg' || clean === 'nonvegetarian' || clean === 'all') return 'nonveg';
  return 'veg';
}

export function isDishDietAllowed(diet: DietType, dish: Pick<DishRow, 'veg_type' | 'jain_friendly'>): boolean {
  if (diet === 'nonveg') return true;
  if (diet === 'eggetarian') return dish.veg_type === 'veg' || dish.veg_type === 'egg';
  if (diet === 'veg') return dish.veg_type === 'veg';
  if (diet === 'jain') return dish.veg_type === 'veg' && Boolean(dish.jain_friendly);
  return false;
}

export function getMatchingAllergens(
  userAllergens: string[],
  dish: Pick<DishRow, 'allergens' | 'name'>
): string[] {
  const normalizedUser = normalizeAllergens(userAllergens);
  if (normalizedUser.length === 0) return [];

  let dishAllergens: string[] = [];
  try {
    const parsed = JSON.parse(dish.allergens);
    if (Array.isArray(parsed)) dishAllergens = normalizeAllergens(parsed);
  } catch {
    dishAllergens = [];
  }

  const matches = new Set<string>();
  for (const allergen of normalizedUser) {
    if (dishAllergens.includes(allergen)) {
      matches.add(allergen);
      continue;
    }
    const nameRegex = NAME_KEYWORD_ALLERGEN_CHECKS[allergen];
    if (nameRegex && nameRegex.test(dish.name)) {
      matches.add(allergen);
    }
  }
  return [...matches];
}

export function assertCanAddDish(params: {
  diet: DietType;
  userAllergens: string[];
  restaurant: RestaurantRow;
  dish: DishRow;
}): void {
  const { diet, userAllergens, restaurant, dish } = params;

  if (!restaurant.is_open) {
    throw new GuardrailError(
      'RESTAURANT_CLOSED',
      `Cannot order from ${restaurant.name} (${restaurant.id}): restaurant is currently closed (open hours: ${restaurant.open_hours}).`,
      409,
      { restaurant_id: restaurant.id, restaurant_name: restaurant.name, open_hours: restaurant.open_hours }
    );
  }

  if (!isDishDietAllowed(diet, dish)) {
    const reason =
      diet === 'jain'
        ? `${dish.name} is not Jain-friendly (veg_type=${dish.veg_type}, jain_friendly=${Boolean(dish.jain_friendly)}).`
        : `${dish.name} (${dish.veg_type}) violates your ${diet} diet profile.`;
    throw new GuardrailError('DIET_BLOCKED', `Blocked by diet guardrail: ${reason}`, 403, {
      dish_id: dish.id,
      dish_name: dish.name,
      dish_veg_type: dish.veg_type,
      jain_friendly: Boolean(dish.jain_friendly),
      user_diet: diet,
    });
  }

  const matchedAllergens = getMatchingAllergens(userAllergens, dish);
  if (matchedAllergens.length > 0) {
    throw new GuardrailError(
      'ALLERGEN_BLOCKED',
      `Blocked by allergen guardrail: ${dish.name} contains ${matchedAllergens.join(', ')}, which is in your allergen list.`,
      403,
      {
        dish_id: dish.id,
        dish_name: dish.name,
        matched_allergens: matchedAllergens,
        user_allergens: normalizeAllergens(userAllergens),
      }
    );
  }
}

export function isHighValueOrder(total: number): boolean {
  return total > CONFIG.highValueThreshold;
}
