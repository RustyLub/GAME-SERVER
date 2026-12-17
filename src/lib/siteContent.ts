import { useEffect, useState } from "react";
import { loadPublicSiteConfig } from "./publicSiteConfig";

export type NewsItem = { id: string; date: string; titleRu: string; titleEn: string; bodyRu: string; bodyEn: string };
export type TextOverride = { from: string; to: string };
export type SiteContent = {
  texts?: TextOverride[];
  banner: { enabled: boolean; ru: string; en: string; url: string };
  home: { titleRu: string; titleEn: string; taglineRu: string; taglineEn: string };
  news: NewsItem[];
};

// Text edited in the admin panel. The site works with its built-in text until this arrives.
export function useSiteContent(): SiteContent | null {
  const [content, setContent] = useState<SiteContent | null>(null);
  useEffect(() => {
    let active = true;
    void loadPublicSiteConfig().then((data) => { if (active) setContent((data?.content as SiteContent) || null); });
    return () => { active = false; };
  }, []);
  return content;
}
