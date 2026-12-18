import { useState } from "react";
type GiveawayLanguage = "ru" | "en";
type GiveawayTab = "active" | "month" | "archive";
const connectCommand = "client.connect 202.36.95.233:26536";
const telegramPost = "https://t.me/rustylub/58";
function copyCommand(message: string) {
  void navigator.clipboard.writeText(connectCommand).then(() => window.dispatchEvent(new CustomEvent("rustylub:toast", { detail: { type: "success", message } }))).catch(() => window.dispatchEvent(new CustomEvent("rustylub:toast", { detail: { type: "error", message } })));
}
export default function GiveawaysPage({ language = "ru" }: { language?: GiveawayLanguage }) {
  const [tab, setTab] = useState<GiveawayTab>("active");
  const en = language === "en";
  const tabs: { id: GiveawayTab; ru: string; en: string }[] = [
    { id: "active", ru: "Актуальные", en: "Active" },
    { id: "month", ru: "За этот месяц", en: "This month" },
    { id: "archive", ru: "Архив", en: "Archive" },
  ];
  const event = (
    <article className="giveaway-feature">
      <header className="giveaway-feature-top">
        <div><span className="giveaway-kicker">RUSTY.LUB / COMMUNITY EVENT 01</span><h2>{en ? "December giveaway" : "Декабрьский розыгрыш"}</h2><p>{en ? "Four prizes for Rusty.Lub players. Complete the requirements and take part." : "Четыре приза для игроков Rusty.Lub. Выполни условия и участвуй в розыгрыше."}</p></div>
        <div className="giveaway-date-block"><span>{en ? "RESULTS" : "ПОДВЕДЕНИЕ ИТОГОВ"}</span><strong>25.12.2026</strong><b>22:00 МСК</b></div>
      </header>
      <div className="giveaway-feature-body">
        <section className="giveaway-prizes-list"><div className="giveaway-subheading"><span>01</span><h3>{en ? "Prize pool" : "Призовой фонд"}</h3><small>{en ? "4 ITEMS" : "4 ПОЗИЦИИ"}</small></div>
          <div className="giveaway-prize-row"><span>01</span><strong>Crystal Assault Rifle Diamond</strong><em>DLC</em></div>
          <div className="giveaway-prize-row"><span>02</span><strong>No Mercy SAP</strong><em>{en ? "SKIN" : "СКИН"}</em></div>
          <div className="giveaway-prize-row"><span>03</span><strong>No Mercy Sheet Metal Double Door</strong><em>{en ? "SKIN" : "СКИН"}</em></div>
          <div className="giveaway-prize-row"><span>04</span><strong>No Mercy HMLMG</strong><em>{en ? "SKIN" : "СКИН"}</em></div>
        </section>
        <aside className="giveaway-entry"><span className="giveaway-kicker">02 / {en ? "PARTICIPATION" : "УЧАСТИЕ"}</span><h3>{en ? "How to enter" : "Условия участия"}</h3><ol>
          <li>{en ? "Subscribe to our Telegram channel, then press “I’m feeling lucky” below the giveaway post in Telegram." : "Подпишись на Telegram-канал, затем нажми «Мне повезёт» под постом розыгрыша в самом Telegram."}<a href={telegramPost} target="_blank" rel="noreferrer">{en ? "Open giveaway post" : "Открыть пост розыгрыша"}</a></li>
          <li>{en ? "Play at least 25 hours on the server. AFK time does not count." : "Проведи на сервере не менее 25 часов реальной игры. AFK-время не учитывается."}</li>
        </ol><a className="giveaway-action" href={telegramPost} target="_blank" rel="noreferrer">{en ? "OPEN GIVEAWAY POST" : "ОТКРЫТЬ ПОСТ В TELEGRAM"}<span>↗</span></a></aside>
      </div>
      <footer className="giveaway-connect"><div><span className="giveaway-kicker">RUSTY.LUB / SERVER</span><strong>{en ? "Join the server" : "Подключайся к серверу"}</strong></div><code>{connectCommand}</code><button type="button" onClick={() => copyCommand(en ? "Connection command copied" : "Команда подключения скопирована")}>{en ? "COPY" : "КОПИРОВАТЬ"}</button></footer>
    </article>
  );
  return <section className="content-section page-section giveaways-page">
    <div className="giveaways-heading"><div><span className="giveaway-kicker">RUSTY.LUB / COMMUNITY</span><h1>{en ? "GIVEAWAYS" : "РОЗЫГРЫШИ"}</h1><p>{en ? "Community events, prizes and results." : "События сообщества, призы и итоги конкурсов."}</p></div><div className="giveaways-heading-index" aria-hidden="true"><span>RL</span><i>COMMUNITY</i></div></div>
    <nav className="giveaways-tabs" aria-label={en ? "Giveaway sections" : "Разделы розыгрышей"}>{tabs.map((item, i) => <button key={item.id} type="button" className={tab === item.id ? "is-active" : ""} aria-pressed={tab === item.id} onClick={() => setTab(item.id)}><span>0{i + 1}</span>{en ? item.en : item.ru}</button>)}</nav>
    <div className="giveaways-content">{tab === "active" && <><div className="giveaways-list-heading"><span>{en ? "NOW OPEN" : "СЕЙЧАС ПРОХОДЯТ"}</span><b>01</b></div>{event}</>}{tab === "month" && <><div className="giveaways-list-heading"><span>{en ? "DECEMBER 2026" : "ДЕКАБРЬ 2026"}</span><b>01</b></div>{event}</>}{tab === "archive" && <div className="giveaways-empty"><span className="giveaway-kicker">{en ? "GIVEAWAY HISTORY" : "ИСТОРИЯ РОЗЫГРЫШЕЙ"}</span><strong>{en ? "No completed giveaways yet" : "Завершённых розыгрышей пока нет"}</strong><p>{en ? "Completed giveaways, dates and confirmed winners will appear here." : "Здесь будут появляться завершённые розыгрыши, даты проведения и подтверждённые победители."}</p></div>}</div>
  </section>;
}