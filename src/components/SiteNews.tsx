import { useSiteContent } from "../lib/siteContent";

type Lang = "ru" | "en";

export function SiteBanner({ lang }: { lang: Lang }) {
  const banner = useSiteContent()?.banner;
  const text = lang === "en" ? banner?.en || banner?.ru : banner?.ru || banner?.en;
  if (!banner?.enabled || !text) return null;
  return <div className="site-banner" role="status">
    {banner.url ? <a href={banner.url}>{text}</a> : <span>{text}</span>}
  </div>;
}

export function NewsSection({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const news = useSiteContent()?.news || [];
  const items = [...news].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3);
  if (!items.length) return null;
  return <section id="news" className="content-section site-news">
    <h2>{en ? "News" : "Новости"}</h2>
    <div className="site-news-list">
      {items.map((item) => <article key={item.id}>
        <time dateTime={item.date}>{new Date(item.date + "T12:00:00Z").toLocaleDateString(en ? "en-GB" : "ru-RU", { day: "numeric", month: "long", year: "numeric" })}</time>
        <h3>{(en ? item.titleEn || item.titleRu : item.titleRu || item.titleEn)}</h3>
        <p>{en ? item.bodyEn || item.bodyRu : item.bodyRu || item.bodyEn}</p>
      </article>)}
    </div>
  </section>;
}
