type GiveawayLanguage = "ru" | "en";

const prizes = [
  {
    name: "Crystal Assault Rifle Diamond (DLC)",
    image: "/brand/giveaways/crystal-assault-rifle.webp",
    alt: "Crystal Assault Rifle Diamond",
    className: "giveaway-prize-image--crystal",
  },
  {
    name: "No Mercy SAP",
    image: "/brand/giveaways/no-mercy-sap.webp",
    alt: "Оригинальное изображение скина No Mercy SAP",
    className: "giveaway-prize-image--sap",
  },
  {
    name: "No Mercy Sheet Metal Double Door",
    image: "/brand/giveaways/no-mercy-sheet-metal-double-door.webp",
    alt: "No Mercy Sheet Metal Double Door",
    className: "giveaway-prize-image--door",
  },
  {
    name: "No Mercy HMLMG",
    image: "/brand/giveaways/no-mercy-hmlmg.webp",
    alt: "No Mercy HMLMG",
    className: "giveaway-prize-image--hmlmg",
  },
] as const;

const connectCommand = "client.connect 202.36.95.233:26536";
const telegramPost = "https://t.me/rustylub/58";

export default function GiveawaysPage({ language = "ru" }: { language?: GiveawayLanguage }) {
  const isEnglish = language === "en";
  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(connectCommand);
      window.dispatchEvent(new CustomEvent("rustylub:toast", {
        detail: { type: "success", message: isEnglish ? "Connection command copied" : "Команда подключения скопирована" },
      }));
    } catch {
      window.dispatchEvent(new CustomEvent("rustylub:toast", {
        detail: { type: "error", message: isEnglish ? "Could not copy the command" : "Не удалось скопировать команду" },
      }));
    }
  };

  return (
    <section className="content-section page-section giveaways-page">
      <div className="giveaways-hero">
        <div className="giveaways-hero-copy">
          <span className="eyebrow">RUSTY.LUB · COMMUNITY</span>
          <h1>{isEnglish ? "GIVEAWAY BY RUSTY.LUB" : "РОЗЫГРЫШ ОТ RUSTY.LUB"}</h1>
          <p>
            {isEnglish
              ? "We’re rewarding our players with four prizes: three skins and one DLC."
              : "Решили порадовать наших игроков и разыграть четыре приза: три скина и один DLC."}
          </p>
          <div className="giveaways-result">
            <span>{isEnglish ? "Giveaway results" : "Итоги розыгрыша"}</span>
            <strong>{isEnglish ? "December 25" : "25 декабря"}</strong>
            <strong>22:00 МСК</strong>
          </div>
          <a className="btn btn-red giveaways-telegram" href={telegramPost} target="_blank" rel="noreferrer">
            {isEnglish ? "Open Telegram post" : "Открыть пост в Telegram"}
          </a>
        </div>
        <div className="giveaways-hero-mark" aria-hidden="true">
          <span>RL</span>
          <span>GIVEAWAY</span>
        </div>
      </div>

      <section className="giveaways-prizes" aria-labelledby="giveaways-prizes-title">
        <div className="giveaways-section-heading">
          <div>
            <span className="eyebrow">RUSTY.LUB · PRIZES</span>
            <h2 id="giveaways-prizes-title">{isEnglish ? "Four prizes" : "Призы розыгрыша"}</h2>
          </div>
          <span className="giveaways-prize-count">{isEnglish ? "4 ITEMS" : "4 ПРИЗА"}</span>
        </div>
        <div className="giveaways-prize-grid">
          {prizes.map((prize, index) => (
            <article className="giveaways-prize-card" key={prize.name}>
              <div className={"giveaways-prize-image " + prize.className}>
                <img src={prize.image} alt={prize.alt} loading="lazy" />
              </div>
              <div className="giveaways-prize-caption">
                <span>0{index + 1}</span>
                <h3>{prize.name}</h3>
              </div>
            </article>
          ))}
        </div>
      </section>

      <div className="giveaways-details">
        <article className="giveaways-detail-card">
          <span className="eyebrow">{isEnglish ? "HOW TO ENTER" : "УЧАСТИЕ"}</span>
          <h2>{isEnglish ? "Entry requirements" : "Условия участия"}</h2>
          <ol>
            <li>
              {isEnglish ? "Subscribe to our Telegram channel." : "Подпишись на наш Telegram-канал."}
              {" "}
              <a href={telegramPost} target="_blank" rel="noreferrer">{isEnglish ? "Open channel" : "Открыть канал"}</a>
            </li>
            <li>
              {isEnglish
                ? "Play at least 25 hours on the server. Only real playtime counts; AFK time is excluded."
                : "Набери не менее 25 часов реальной игры на сервере. AFK-время не учитывается."}
            </li>
          </ol>
          <p className="giveaways-result-note">
            {isEnglish ? "Results: December 25 at 22:00 MSK." : "Итоги розыгрыша — 25 декабря в 22:00 МСК."}
          </p>
        </article>

        <article className="giveaways-detail-card giveaways-connect-card">
          <span className="eyebrow">{isEnglish ? "SERVER CONNECTION" : "RUSTY.LUB · SERVER"}</span>
          <h2>{isEnglish ? "Join the server" : "Подключение к серверу"}</h2>
          <p>{isEnglish ? "Connect directly from the Rust console." : "Введи команду в консоли Rust:"}</p>
          <div className="giveaways-connect-line">
            <code>{connectCommand}</code>
            <button type="button" onClick={copyCommand}>{isEnglish ? "Copy" : "Скопировать"}</button>
          </div>
        </article>
      </div>
    </section>
  );
}
