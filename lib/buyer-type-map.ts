export interface BuyerTypeConfig {
  categories: string[];
  nameKeywords: string[];
  maxRequests?: number;
}

export const DEFAULT_BUYER_TYPE_MAP: Record<string, BuyerTypeConfig> = {
  "Importers": {
    categories: ["commercial.wholesale"],
    nameKeywords: ["import", "wholesale", "trading", "distribut"],
  },
  "Wholesalers": {
    categories: ["commercial.wholesale"],
    nameKeywords: ["wholesale", "import", "trading"],
  },
  "Retailers": {
    categories: ["commercial"],
    nameKeywords: ["retail", "gift", "boutique"],
  },
  "Wellness Stores": {
    categories: ["healthcare.alternative", "sport.fitness"],
    nameKeywords: ["wellness", "healing", "holistic", "sound", "spa"],
  },
  "Distributors": {
    categories: ["commercial.wholesale"],
    nameKeywords: ["distribut", "trading", "supply"],
  },
  "Showrooms": {
    categories: ["commercial.interior_decoration", "commercial.houseware", "commercial.furniture"],
    nameKeywords: ["showroom", "decor", "home goods"],
  },
  "Yoga Studios": {
    categories: ["sport.fitness"],
    nameKeywords: ["yoga", "meditation"],
  },
  "Metaphysical Shops": {
    categories: ["commercial.gift_and_souvenir", "commercial"],
    nameKeywords: ["crystal", "metaphysical", "spiritual", "new age", "healing"],
  },
  "Gift Shops": {
    categories: ["commercial.gift_and_souvenir"],
    nameKeywords: ["gift", "souvenir", "novelty"],
  },
  "Himalayan Import Stores": {
    categories: ["commercial"],
    nameKeywords: ["himalayan", "tibetan", "nepal"],
  },
  "Home Decor Shops": {
    categories: ["commercial.interior_decoration", "commercial.houseware"],
    nameKeywords: ["decor", "home goods", "interior"],
  },
};

export const MAX_KEYWORDS_PER_BUYER_TYPE = 2;

export function getBuyerTypeConfig(
  buyerType: string,
  customMap?: Record<string, Partial<BuyerTypeConfig>>
): BuyerTypeConfig {
  const normalized = buyerType.trim().toLowerCase();

  // 1. Check custom overrides first
  if (customMap) {
    for (const [key, config] of Object.entries(customMap)) {
      if (key.trim().toLowerCase() === normalized) {
        const base = DEFAULT_BUYER_TYPE_MAP[key] || { categories: ["commercial"], nameKeywords: [] };
        return {
          categories: config.categories || base.categories,
          nameKeywords: config.nameKeywords || base.nameKeywords,
          maxRequests: config.maxRequests ?? base.maxRequests ?? MAX_KEYWORDS_PER_BUYER_TYPE,
        };
      }
    }
  }

  // 2. Exact or plural match against DEFAULT_BUYER_TYPE_MAP
  for (const [key, config] of Object.entries(DEFAULT_BUYER_TYPE_MAP)) {
    const k = key.toLowerCase();
    if (k === normalized || k === `${normalized}s` || `${k}s` === normalized) {
      return {
        ...config,
        maxRequests: config.maxRequests ?? MAX_KEYWORDS_PER_BUYER_TYPE,
      };
    }
  }

  // 3. Substring matching for convenience
  if (normalized.includes("import")) return { ...DEFAULT_BUYER_TYPE_MAP["Importers"], maxRequests: MAX_KEYWORDS_PER_BUYER_TYPE };
  if (normalized.includes("wholesale")) return { ...DEFAULT_BUYER_TYPE_MAP["Wholesalers"], maxRequests: MAX_KEYWORDS_PER_BUYER_TYPE };
  if (normalized.includes("retail")) return { ...DEFAULT_BUYER_TYPE_MAP["Retailers"], maxRequests: MAX_KEYWORDS_PER_BUYER_TYPE };
  if (normalized.includes("wellness")) return { ...DEFAULT_BUYER_TYPE_MAP["Wellness Stores"], maxRequests: MAX_KEYWORDS_PER_BUYER_TYPE };
  if (normalized.includes("distribut")) return { ...DEFAULT_BUYER_TYPE_MAP["Distributors"], maxRequests: MAX_KEYWORDS_PER_BUYER_TYPE };
  if (normalized.includes("showroom")) return { ...DEFAULT_BUYER_TYPE_MAP["Showrooms"], maxRequests: MAX_KEYWORDS_PER_BUYER_TYPE };
  if (normalized.includes("yoga")) return { ...DEFAULT_BUYER_TYPE_MAP["Yoga Studios"], maxRequests: MAX_KEYWORDS_PER_BUYER_TYPE };
  if (normalized.includes("metaphysical") || normalized.includes("spiritual")) return { ...DEFAULT_BUYER_TYPE_MAP["Metaphysical Shops"], maxRequests: MAX_KEYWORDS_PER_BUYER_TYPE };
  if (normalized.includes("gift")) return { ...DEFAULT_BUYER_TYPE_MAP["Gift Shops"], maxRequests: MAX_KEYWORDS_PER_BUYER_TYPE };
  if (normalized.includes("himalayan") || normalized.includes("tibetan")) return { ...DEFAULT_BUYER_TYPE_MAP["Himalayan Import Stores"], maxRequests: MAX_KEYWORDS_PER_BUYER_TYPE };
  if (normalized.includes("decor")) return { ...DEFAULT_BUYER_TYPE_MAP["Home Decor Shops"], maxRequests: MAX_KEYWORDS_PER_BUYER_TYPE };

  // Fallback
  return {
    categories: ["commercial"],
    nameKeywords: [normalized],
    maxRequests: MAX_KEYWORDS_PER_BUYER_TYPE,
  };
}
