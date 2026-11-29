export interface BuyerTypeConfig {
  categories: string[];
  nameKeywords: string[];
  maxRequests?: number;
  overtureTaxonomies?: string[];
  overtureBasicCategories?: string[];
  nameRegex?: string;
  apolloTitles?: string[];
}

export const DEFAULT_BUYER_TYPE_MAP: Record<string, BuyerTypeConfig> = {
  "Importers": {
    categories: ["commercial.wholesale"],
    nameKeywords: ["import", "wholesale", "trading", "distribut"],
    overtureTaxonomies: ["importer", "import_export_service", "wholesaler"],
    overtureBasicCategories: ["supplier_or_distributor", "wholesaler"],
    nameRegex: "(?i)(import|trading|international|consignee)",
    apolloTitles: ["Import Manager", "Importer", "Director of Imports", "Purchasing Director", "Procurement Manager"],
  },
  "Wholesalers": {
    categories: ["commercial.wholesale"],
    nameKeywords: ["wholesale", "import", "trading"],
    overtureTaxonomies: ["wholesaler", "furniture_wholesaler", "supplier_or_distributor"],
    overtureBasicCategories: ["wholesaler", "supplier_or_distributor"],
    nameRegex: "(?i)(wholesale|distributor|trading|supply|b2b)",
    apolloTitles: ["Wholesale Buyer", "Purchasing Manager", "Category Manager", "Merchandising Manager", "Owner"],
  },
  "Retailers": {
    categories: ["commercial"],
    nameKeywords: ["retail", "gift", "boutique"],
    overtureTaxonomies: ["specialty_store", "gift_shop", "home_decor_store"],
    overtureBasicCategories: ["specialty_store"],
    nameRegex: "(?i)(boutique|retail|shop|market|store)",
    apolloTitles: ["Store Owner", "Retail Buyer", "Boutique Owner", "General Manager", "Purchaser"],
  },
  "Wellness Stores": {
    categories: ["healthcare.alternative", "sport.fitness"],
    nameKeywords: ["wellness", "healing", "holistic", "sound", "spa"],
    overtureTaxonomies: ["wellness_service", "health_and_wellness_club", "spiritual_items_store"],
    overtureBasicCategories: ["wellness_service"],
    nameRegex: "(?i)(wellness|holistic|sound healing|reiki|spa|therapy)",
    apolloTitles: ["Spa Director", "Wellness Director", "Studio Owner", "Holistic Practitioner", "Buyer"],
  },
  "Distributors": {
    categories: ["commercial.wholesale"],
    nameKeywords: ["distribut", "trading", "supply"],
    overtureTaxonomies: ["supplier_or_distributor", "wholesaler", "import_export_service"],
    overtureBasicCategories: ["supplier_or_distributor", "wholesaler"],
    nameRegex: "(?i)(distribut|supply|trading|logistics|depot)",
    apolloTitles: ["Distribution Manager", "Director of Procurement", "Supply Chain Manager", "VP Procurement"],
  },
  "Showrooms": {
    categories: ["commercial.interior_decoration", "commercial.houseware", "commercial.furniture"],
    nameKeywords: ["showroom", "decor", "home goods"],
    overtureTaxonomies: ["home_decor_store", "furniture_store", "furniture_accessory_store"],
    overtureBasicCategories: ["furniture_store", "specialty_store"],
    nameRegex: "(?i)(showroom|design studio|home goods|gallery|interior)",
    apolloTitles: ["Showroom Director", "Interior Designer", "Showroom Manager", "Gallery Director", "Curator"],
  },
  "Yoga Studios": {
    categories: ["sport.fitness"],
    nameKeywords: ["yoga", "meditation"],
    overtureTaxonomies: ["yoga_studio", "meditation_center"],
    overtureBasicCategories: ["wellness_service"],
    nameRegex: "(?i)(yoga|meditation|prana|zen|mindful)",
    apolloTitles: ["Studio Owner", "Founder", "Managing Director", "Retail Coordinator"],
  },
  "Metaphysical Shops": {
    categories: ["commercial.gift_and_souvenir", "commercial"],
    nameKeywords: ["crystal", "metaphysical", "spiritual", "new age", "healing"],
    overtureTaxonomies: ["religious_and_spiritual_goods_store", "spiritual_items_store", "gift_shop"],
    overtureBasicCategories: ["specialty_store", "gift_shop"],
    nameRegex: "(?i)(crystal|metaphysical|spiritual|tarot|new age|chakra|esoteric)",
    apolloTitles: ["Shop Owner", "Proprietor", "Inventory Buyer", "Store Manager"],
  },
  "Gift Shops": {
    categories: ["commercial.gift_and_souvenir"],
    nameKeywords: ["gift", "souvenir", "novelty"],
    overtureTaxonomies: ["gift_shop", "flowers_and_gifts_store", "souvenir_store", "corporate_gift_supplier"],
    overtureBasicCategories: ["gift_shop", "flowers_and_gifts_store"],
    nameRegex: "(?i)(gift|souvenir|novelty|present|curio|craft)",
    apolloTitles: ["Gift Shop Owner", "Merchandise Buyer", "Buyer", "Store Manager"],
  },
  "Himalayan Import Stores": {
    categories: ["commercial"],
    nameKeywords: ["himalayan", "tibetan", "nepal"],
    overtureTaxonomies: ["specialty_store", "gift_shop", "importer"],
    overtureBasicCategories: ["specialty_store", "supplier_or_distributor"],
    nameRegex: "(?i)(himalayan|tibetan|nepal|singing bowl|buddhist|ethnic)",
    apolloTitles: ["Owner", "Founder", "Managing Partner", "Import Buyer"],
  },
  "Home Decor Shops": {
    categories: ["commercial.interior_decoration", "commercial.houseware"],
    nameKeywords: ["decor", "home goods", "interior"],
    overtureTaxonomies: ["home_decor_store", "furniture_accessory_store", "b2b_furniture_and_housewares"],
    overtureBasicCategories: ["furniture_store", "specialty_store"],
    nameRegex: "(?i)(decor|home goods|interior|furnishing|handicraft|acoustic)",
    apolloTitles: ["Interior Designer", "Home Decor Buyer", "Creative Director", "Owner", "Principal"],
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

export function getOvertureBuyerTypeConfig(buyerType: string): {
  taxonomies: string[];
  basicCategories: string[];
  nameRegex: string;
} {
  const config = getBuyerTypeConfig(buyerType);
  return {
    taxonomies: config.overtureTaxonomies || ["specialty_store", "wholesaler"],
    basicCategories: config.overtureBasicCategories || ["specialty_store", "wholesaler"],
    nameRegex: config.nameRegex || "(?i)(store|shop|wholesale|trading)",
  };
}

export function getAllConfiguredOvertureTaxonomies(): string[] {
  const all = new Set<string>();
  for (const config of Object.values(DEFAULT_BUYER_TYPE_MAP)) {
    if (config.overtureTaxonomies) {
      config.overtureTaxonomies.forEach((t) => all.add(t));
    }
    if (config.overtureBasicCategories) {
      config.overtureBasicCategories.forEach((b) => all.add(b));
    }
  }
  return Array.from(all);
}

export function getApolloTitlesForBuyerTypes(buyerTypes: string[]): string[] {
  const titles = new Set<string>();
  for (const bt of buyerTypes) {
    const config = getBuyerTypeConfig(bt);
    if (config.apolloTitles) {
      config.apolloTitles.forEach((t) => titles.add(t));
    }
  }
  if (titles.size === 0) {
    return ["Buyer", "Purchasing Manager", "Procurement Director", "Owner"];
  }
  return Array.from(titles);
}
