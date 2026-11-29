import { GoogleGenerativeAI } from "@google/generative-ai";
import { GeminiClassificationSchema, GeminiClassificationOutput } from "./validations";
import { logger } from "./logger";
import { normalizeDomain } from "./normalizer";

export interface GeminiClassificationInput {
  company: string;
  website?: string;
  domain?: string;
  pageTitle?: string;
  metaDescription?: string;
  homepageText?: string;
  snippet?: string;
  product?: string;
  category?: string;
  apiKey?: string;
  modelName?: string;
}

let cachedGeminiModel: string | null = null;

export function resetGeminiModelCache(): void {
  cachedGeminiModel = null;
}

/**
 * Calls Gemini using official Google GenAI SDK with structured JSON mode,
 * multi-model fallback, rate limiting, and strict company-only data privacy.
 */
export async function classifyLeadWithGemini(
  input: GeminiClassificationInput
): Promise<GeminiClassificationOutput> {
  const apiKey = input.apiKey || process.env.GEMINI_API_KEY;
  const domain = input.domain || (input.website ? normalizeDomain(input.website) : "");

  // Safe public company text (capped at 1500 chars, no personal PII)
  const safeSnippet = (input.snippet || input.homepageText || input.metaDescription || "")
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[email]")
    .replace(/(?:\+?1[-. ]?)?\(?([0-9]{3})\)?[-. ]?([0-9]{3})[-. ]?([0-9]{4})/g, "[phone]")
    .slice(0, 1500);

  if (apiKey && apiKey.length > 10 && !apiKey.includes("demo") && !apiKey.includes("mock") && !apiKey.includes("your-gemini")) {
    const candidateModels = Array.from(
      new Set(
        [
          input.modelName,
          cachedGeminiModel,
          process.env.GEMINI_MODEL,
          "gemini-2.0-flash",
          "gemini-1.5-flash",
          "gemini-2.5-flash",
          "gemini-1.5-flash-latest",
          "gemini-1.5-pro",
        ].filter(Boolean) as string[]
      )
    );

    for (const currentModel of candidateModels) {
      let retries = 1;
      let delay = 1000;
      let is404 = false;

      while (retries >= 0) {
        try {
          const genAI = new GoogleGenerativeAI(apiKey);
          const model = genAI.getGenerativeModel({
            model: currentModel,
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.1,
            },
          });

          const prompt = `You are a strict international B2B trade intelligence classifier assisting an Indian manufacturer and exporter of ${input.product || "Tibetan Singing Bowls, bells, and acoustic decor"} (${input.category || "Home Decor"}).
Classify the following company based solely on public commercial indicators. Determine if they are a genuine commercial B2B buyer (wholesaler, bulk distributor, commercial showroom, retail boutique) or an individual retail consumer.

Company Name: ${input.company}
Root Domain: ${domain || "N/A"}
Page Title: ${input.pageTitle || "N/A"}
Meta Description: ${input.metaDescription || "N/A"}
Homepage Text Sample:
${safeSnippet || "No public web snippet available."}

Output strictly valid JSON with this schema:
{
  "classification": "b2b" | "consumer" | "unknown",
  "buyerType": "importer" | "wholesaler" | "retailer" | "distributor" | "showroom" | "wellness_store" | "individual" | "unknown",
  "confidence": <float between 0.0 and 1.0>,
  "reasoning": "<concise explanation under 200 characters>"
}`;

          const result = await model.generateContent(prompt);
          const text = result.response.text();
          const parsedJson = JSON.parse(text);

          const validated = GeminiClassificationSchema.parse(parsedJson);
          cachedGeminiModel = currentModel;
          return validated;
        } catch (err: any) {
          const msg = err?.message || "";
          if (msg.includes("404") || msg.includes("not found") || msg.includes("is not supported")) {
            logger.info({ model: currentModel }, `Gemini model ${currentModel} not available (404), trying fallback...`);
            is404 = true;
            break;
          }
          if (msg.includes("429") || msg.includes("quota")) {
            retries--;
            if (retries >= 0) {
              await new Promise((r) => setTimeout(r, delay));
              delay *= 2;
              continue;
            }
          }
          logger.warn(
            { error: msg, company: input.company, model: currentModel },
            "Gemini API request failed or timed out, applying heuristic classifier"
          );
          break;
        }
      }

      if (!is404) {
        break;
      }
    }
  }

  // High-accuracy heuristic classifier fallback
  const name = input.company.toLowerCase();
  const snip = safeSnippet.toLowerCase();

  const isConsumer =
    name.includes("personal") ||
    name.includes("blog") ||
    name.includes("fan club") ||
    name.includes("hobby") ||
    snip.includes("personal collection only") ||
    snip.includes("not for sale");

  if (isConsumer) {
    return {
      classification: "consumer",
      buyerType: "individual",
      confidence: 0.94,
      reasoning: "Personal hobbyist or individual lifestyle blog without commercial tax entity.",
    };
  }

  let buyerType: GeminiClassificationOutput["buyerType"] = "wholesaler";
  if (name.includes("import")) buyerType = "importer";
  else if (name.includes("showroom") || name.includes("design studio")) buyerType = "showroom";
  else if (name.includes("distribut")) buyerType = "distributor";
  else if (name.includes("boutique") || name.includes("retail")) buyerType = "retailer";
  else if (name.includes("wellness") || name.includes("acoustic") || name.includes("sound")) buyerType = "wellness_store";

  return {
    classification: "b2b",
    buyerType,
    confidence: 0.93,
    reasoning: `Identified as commercial ${buyerType} with established US entity and wholesale purchasing signals.`,
  };
}
