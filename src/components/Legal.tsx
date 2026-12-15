import type { ReactNode } from "react";

type Lang = "ru" | "en";
type Section = { id: string; title: string; body: ReactNode };

const MAIL = "rusty.lub-slq@inbox.ru";
const mail = <a href={"mailto:" + MAIL}>{MAIL}</a>;

function Document({ lang, sections }: { lang: Lang; sections: Section[] }) {
  return <div className="legal">
    <nav className="legal-toc" aria-label={lang === "en" ? "Contents" : "Содержание"}>
      <ol>{sections.map((section) => <li key={section.id}><a href={"#" + section.id}>{section.title}</a></li>)}</ol>
    </nav>
    <div className="legal-text">
      <p className="legal-date">{lang === "en" ? "Updated 15 December 2026" : "Редакция от 15 декабря 2026 года"}</p>
      {sections.map((section) => <section key={section.id} id={section.id}><h2>{section.title}</h2>{section.body}</section>)}
    </div>
  </div>;
}

export function Privacy({ lang }: { lang: Lang }) {
  const en = lang === "en";
  return <Document lang={lang} sections={en ? [
    { id: "who", title: "Who processes your data", body: <p>The rusty-lub.online website and the Rusty.Lub game server are an unofficial community project run by a self-employed person registered in Russia. For any data question write to {mail}.</p> },
    { id: "data", title: "What we process", body: <ul>
      <li><strong>Steam sign-in:</strong> SteamID64, public nickname and avatar. We never receive your Steam password.</li>
      <li><strong>Account:</strong> the display name you set yourself and the date of sign-in.</li>
      <li><strong>Discord, only if you link it:</strong> Discord ID, username and avatar. The access token is not stored.</li>
      <li><strong>Game statistics:</strong> SteamID64, in-game nickname, kills, deaths, playtime and gathered resources. They appear in the public leaderboard.</li>
      <li><strong>Purchases:</strong> order and transaction numbers, amount, status and dates. Card details are handled by the payment provider only.</li>
      <li><strong>Technical data:</strong> IP address and browser details that hosting providers receive with every request.</li>
    </ul> },
    { id: "why", title: "Why we need it", body: <p>To sign you in, show your account and statistics, run the leaderboard, deliver a purchased VIP pass, protect the service from abuse and answer your requests. We do not sell data or use it for advertising.</p> },
    { id: "services", title: "Services involved", body: <><ul>
      <li>Steam (Valve): sign-in and public profile.</li>
      <li>Google Firebase: accounts and database.</li>
      <li>Render: the sign-in server. GitHub Pages: website hosting.</li>
      <li>Discord: account linking, when you choose it.</li>
      <li>Platega: payments, once the store is open. It receives an identifier derived from your SteamID64, not your email.</li>
      <li>BattleMetrics and RustMaps: the player count and map load directly from them, so they see your IP address.</li>
    </ul><p>These services may process data outside Russia.</p></> },
    { id: "storage", title: "How long we keep it", body: <p>Account and statistics are kept until you ask us to delete them. Sign-in check cookies live up to 5 minutes. Order records are kept as long as tax and consumer law require.</p> },
    { id: "rights", title: "Your rights", body: <p>You can ask what we hold about you, have it corrected or deleted and withdraw consent. Write to {mail} with your SteamID64. You can unlink Discord yourself in your account.</p> },
  ] : [
    { id: "who", title: "Кто обрабатывает данные", body: <p>Сайт rusty-lub.online и игровой сервер Rusty.Lub — неофициальный проект сообщества. Его ведёт самозанятый, зарегистрированный в России. По вопросам о данных пишите на {mail}.</p> },
    { id: "data", title: "Какие данные мы обрабатываем", body: <ul>
      <li><strong>Вход через Steam:</strong> SteamID64, публичный ник и аватар. Пароль Steam мы не получаем.</li>
      <li><strong>Кабинет:</strong> имя, которое вы задали сами, и дата входа.</li>
      <li><strong>Discord, только если вы его привязали:</strong> Discord ID, имя и аватар. Токен доступа не сохраняется.</li>
      <li><strong>Игровая статистика:</strong> SteamID64, игровой ник, убийства, смерти, время в игре и собранные ресурсы. Они видны в общем рейтинге.</li>
      <li><strong>Покупки:</strong> номера заказа и транзакции, сумма, статус и даты. Данные карты получает только платёжный провайдер.</li>
      <li><strong>Технические данные:</strong> IP-адрес и сведения о браузере, которые хостинг получает с каждым запросом.</li>
    </ul> },
    { id: "why", title: "Зачем они нужны", body: <p>Чтобы выполнить вход, показать кабинет и статистику, вести рейтинг, выдать купленный VIP-пропуск, защитить сервис от злоупотреблений и отвечать на обращения. Мы не продаём данные и не используем их для рекламы.</p> },
    { id: "services", title: "Какие сервисы участвуют", body: <><ul>
      <li>Steam (Valve): вход и публичный профиль.</li>
      <li>Google Firebase: учётные записи и база данных.</li>
      <li>Render: сервер входа. GitHub Pages: размещение сайта.</li>
      <li>Discord: привязка аккаунта, если вы её выбрали.</li>
      <li>Platega: оплата после открытия магазина. Получает идентификатор на основе SteamID64, а не вашу почту.</li>
      <li>BattleMetrics и RustMaps: число игроков и карта загружаются прямо от них, поэтому они видят ваш IP-адрес.</li>
    </ul><p>Эти сервисы могут обрабатывать данные за пределами России.</p></> },
    { id: "storage", title: "Сколько храним", body: <p>Кабинет и статистика хранятся, пока вы не попросите их удалить. Проверочные cookies входа живут до 5 минут. Сведения о заказах хранятся столько, сколько требуют налоговое законодательство и защита прав потребителей.</p> },
    { id: "rights", title: "Ваши права", body: <p>Вы можете узнать, какие данные о вас есть, исправить или удалить их и отозвать согласие. Напишите на {mail} и укажите SteamID64. Discord можно отвязать самостоятельно в кабинете.</p> },
  ]} />;
}

export function Cookies({ lang }: { lang: Lang }) {
  const en = lang === "en";
  const prefix = en ? "/en" : "";
  return <Document lang={lang} sections={en ? [
    { id: "cookies", title: "Cookies", body: <><ul>
      <li><strong>rustylub_steam_state</strong> protects Steam sign-in from request forgery. Up to 5 minutes.</li>
      <li><strong>rustylub_discord_state</strong> does the same for Discord linking. Up to 5 minutes.</li>
    </ul><p>Both are set by the sign-in server only when you start the action.</p></> },
    { id: "storage", title: "Browser storage", body: <p>After sign-in, Firebase keeps your session in the browser so you do not have to sign in on every visit. It is removed when you press “Sign out” or clear site data.</p> },
    { id: "ads", title: "Analytics and advertising", body: <p>We do not use analytics or advertising cookies. If that changes, we will describe them here first.</p> },
    { id: "control", title: "How to turn them off", body: <p>You can delete or block cookies in your browser settings. Sign-in and Discord linking will then stop working; the rest of the site keeps working. See also the <a href={prefix + "/privacy"}>privacy policy</a>.</p> },
  ] : [
    { id: "cookies", title: "Файлы cookie", body: <><ul>
      <li><strong>rustylub_steam_state</strong> защищает вход через Steam от подделки запроса. До 5 минут.</li>
      <li><strong>rustylub_discord_state</strong> делает то же при привязке Discord. До 5 минут.</li>
    </ul><p>Их создаёт сервер входа и только когда вы начинаете это действие.</p></> },
    { id: "storage", title: "Хранилище браузера", body: <p>После входа Firebase запоминает сессию в браузере, чтобы не входить при каждом посещении. Она удаляется кнопкой «Выйти» или очисткой данных сайта.</p> },
    { id: "ads", title: "Аналитика и реклама", body: <p>Аналитические и рекламные cookies не используются. Если они появятся, мы заранее опишем их здесь.</p> },
    { id: "control", title: "Как отключить", body: <p>Cookies можно удалить или запретить в настройках браузера. Тогда перестанут работать вход и привязка Discord, остальной сайт будет доступен. См. также <a href="/privacy">политику конфиденциальности</a>.</p> },
  ]} />;
}

export function Terms({ lang }: { lang: Lang }) {
  const en = lang === "en";
  return <Document lang={lang} sections={en ? [
    { id: "site", title: "About the site", body: <p>The site tells you about the Rusty.Lub EU Medium server, its wipes and community, and gives access to a player account. The project is unofficial and not affiliated with Facepunch Studios.</p> },
    { id: "account", title: "Account", body: <p>Sign-in is through Steam only. You are responsible for the security of your Steam account.</p> },
    { id: "server", title: "Game server", body: <p>Everyone who plays follows the <a href="/en/rules">server rules</a>. Availability, the wipe schedule and settings may change; announcements are posted on Discord. Uninterrupted operation is not guaranteed.</p> },
    { id: "vip", title: "VIP Queue Pass", body: <p>A one-time pass for 7 days that skips the connection queue. It gives no items, resources or boosted rates and does not guarantee a free slot. Price: 180 ₽. The period starts after payment is confirmed and the right is granted on the server. There is no auto-renewal. The seller is registered in Russia as self-employed.</p> },
    { id: "refunds", title: "Payment and refunds", body: <p>Payments go through Platega once the store is open. An unpaid order expires by itself. For a refund write to {mail} with the order number and SteamID64. The part of the service already provided, documented expenses and mandatory consumer rights are taken into account. If a paid pass was not granted because of a technical error, you can get a full refund.</p> },
    { id: "changes", title: "Changes and contact", body: <p>The current version of these terms is published on this page with its date. Questions: {mail}.</p> },
  ] : [
    { id: "site", title: "О сайте", body: <p>Сайт рассказывает о сервере Rusty.Lub EU Medium, вайпах и сообществе и даёт доступ к кабинету игрока. Проект неофициальный и не связан с Facepunch Studios.</p> },
    { id: "account", title: "Учётная запись", body: <p>Вход возможен только через Steam. За безопасность своего Steam-аккаунта отвечаете вы.</p> },
    { id: "server", title: "Игровой сервер", body: <p>Все игроки соблюдают <a href="/rules">правила сервера</a>. Доступность, расписание вайпов и настройки могут меняться, объявления выходят в Discord. Бесперебойная работа не гарантируется.</p> },
    { id: "vip", title: "VIP Queue Pass", body: <p>Разовый пропуск очереди подключения на 7 суток. Не даёт предметов, ресурсов и повышенных рейтов и не гарантирует свободный слот. Стоимость — 180 ₽. Срок начинается после подтверждения оплаты и выдачи права на сервере. Автопродления нет. Продавец зарегистрирован в России как самозанятый.</p> },
    { id: "refunds", title: "Оплата и возврат", body: <p>После открытия магазина оплата проходит через Platega. Неоплаченный заказ истекает сам. Для возврата напишите на {mail}, укажите номер заказа и SteamID64. Учитываются уже оказанная часть услуги, подтверждённые расходы и обязательные права потребителя. Если оплаченный пропуск не выдан из-за технической ошибки, вы вправе получить полный возврат.</p> },
    { id: "changes", title: "Изменения и связь", body: <p>Действующая редакция с датой всегда опубликована на этой странице. Вопросы: {mail}.</p> },
  ]} />;
}
