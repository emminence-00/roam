import { generateStrictJson } from "@/lib/llm";
import { extractSourceContextFromInstruction } from "@/lib/creative/engine";
import { sanitizeBrandProfile } from "@/lib/creative/brand";
import type { BrandProfile } from "@/lib/types";

/**
 * Drafts a Brand Brain from a public website.
 *
 * This is the OpenAdKit "paste a URL, get a brand" flow. It is kept in its own
 * module because it pulls in the LLM client and the page fetcher, while the
 * pure helpers in `brand.ts` are imported by settings, planning and the
 * pipeline on every request.
 */
interface ExtractedBrand {
  name?: string;
  positioning?: string;
  audience?: string;
  voice?: string;
  content_pillars?: string[];
  hashtags?: string[];
  banned_words?: string[];
  primary_cta?: string;
  visual_style?: string;
}

/**
 * Reads a public website and drafts a Brand Brain for it.
 *
 * This is the OpenAdKit "paste a URL, get a brand" flow, but it writes into
 * the same `settings.brand_profile` the agent already uses.
 */
export async function extractBrandProfileFromUrl(
  rawUrl: string
): Promise<{ profile: BrandProfile; sourceTitle: string }> {
  const url = rawUrl.trim();
  if (!/^https?:\/\//i.test(url)) {
    throw new Error("Enter a full URL, for example https://yourbrand.com");
  }

  const source = await extractSourceContextFromInstruction(url);
  if (!source) {
    throw new Error(
      "Could not read that page. Use a public https URL that returns HTML."
    );
  }

  const result = await generateStrictJson<ExtractedBrand>({
    system: [
      "You are a brand strategist building a compact Brand Brain for a social media agent.",
      "Infer only what the page supports. Do not invent awards, prices, or claims.",
      "Write the voice as an instruction the copywriter can follow.",
    ].join(" "),
    userPrompt: [
      `Website: ${source.url}`,
      `Page title: ${source.title}`,
      `Page text: ${source.summary}`,
      "",
      "Return JSON with:",
      "name (brand or account name),",
      "positioning (one sentence: what it is, who it is for, why it is different),",
      "audience (specific person, not 'everyone'),",
      "voice (2-4 adjectives plus one do/don't instruction),",
      "content_pillars (3-5 recurring themes),",
      "hashtags (5-10 lowercase tags without #),",
      "banned_words (words that would sound off-brand for this account),",
      "primary_cta (short default CTA),",
      "visual_style (one of 'editorial', 'swiss', 'noir', 'bold').",
    ].join("\n"),
    maxTokens: 1200,
  });

  const profile = sanitizeBrandProfile({
    ...result.data,
    website: source.url,
    offer_url: source.url,
  });

  return { profile, sourceTitle: source.title };
}
