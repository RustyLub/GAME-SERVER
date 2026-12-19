import { lazy, Suspense, type ReactNode } from "react";
import { Cookies, Privacy, Terms } from "../components/Legal";
import { SITE_CONFIG, VIP_PRICE_RUB, VIP_SALE_PRICE_RUB, VIP_SALE_END_AT } from "../config/site";
import { Home, NextWipe, ServerList, ServerShowcase, ServerOverview, WipeCountdown, UpcomingWipes, WipeDays } from "../components/Server";

import PlayerLeaderboard from "../components/PlayerLeaderboard";
import DiscordBoostCheckout from "../components/DiscordBoostCheckout";
import { auth, onAuthStateChanged } from "../lib/auth";
import { usePublicSiteConfig } from "../lib/publicSiteConfig";
import { useEffect, useState } from "react";
const AccountPanel = lazy(() => import("../AccountPanel"));
const CommunityAccounts = lazy(() => import("../components/CommunityAccounts"));

export const pageMeta: Record<string, { title: string; description: string }> = {
  "/": { title: "Rusty.Lub — европейский сервер Rust Vanilla x1", description: "Сервер Rusty.Lub EU Medium: классический Rust x1, адрес подключения, расписание вайпов и правила." },
  "/servers": { title: "Серверы Rusty.Lub — каталог игровых серверов", description: "Сервер Rusty.Lub EU Medium: онлайн, дата вайпа и подключение." },
  "/community": { title: "Официальные площадки Rusty.Lub", description: "Официальные сообщества, сайт, игровые инструменты и контакты Rusty.Lub." },
  "/wipes": { title: "Вайпы серверов Rusty.Lub", description: "Расписание плановых вайпов игровых серверов сети Rusty.Lub." },
  "/rules": { title: "Правила — Rusty.Lub", description: "Правила честной игры и поведения в сообществе Rusty.Lub." },
  "/support": { title: "Поддержка — Rusty.Lub", description: "Ответы на вопросы и способы связаться с командой Rusty.Lub." },
  "/privacy": { title: "Политика конфиденциальности — Rusty.Lub", description: "Информация об обработке данных на сайте Rusty.Lub." },
  "/cookies": { title: "Политика cookies — Rusty.Lub", description: "Какие технические cookies использует сайт Rusty.Lub и зачем." },
  "/terms": { title: "Пользовательское соглашение — Rusty.Lub", description: "Пользовательское соглашение сайта Rusty.Lub, условия покупок и возвратов." },
  "/account": { title: "Личный кабинет — Rusty.Lub", description: "Вход через Steam и профиль игрока Rusty.Lub." },
  "/link": { title: "Привязка аккаунтов — Rusty.Lub", description: "Связь игровых и community-аккаунтов Rusty.Lub." },
  "/leaderboards": { title: "Статистика игроков — Rusty.Lub", description: "Рейтинг игроков Rusty.Lub EU Medium за текущий вайп, прошлые вайпы и всё время." },
  "/store": { title: "Магазин — Rusty.Lub", description: "VIP Queue Pass и Discord Boosts для сообщества Rusty.Lub." },
  "/store/vip": { title: "VIP Queue Pass — Магазин Rusty.Lub", description: "Приоритетный вход на сервер Rusty.Lub и оформление VIP Queue Pass." },
  "/store/vip/success": { title: "Заказ получен — Rusty.Lub", description: "Подтверждение тестового оформления VIP Queue Pass для владельца сайта." },
  "/store/discord-boosts": { title: "Discord Boosts — Магазин Rusty.Lub", description: "Оформление бустов для Discord-сообщества Rusty.Lub." },
  "/clans": { title: "Кланы — Rusty.Lub", description: "Создание клана, состав, роли и приглашения на Rusty.Lub." },
  "/giveaways": { title: "Розыгрыши — Rusty.Lub", description: "Розыгрыш Rusty.Lub: четыре приза, условия участия и итоги 25 декабря в 22:00 МСК." },
  "/en": { title: "Rusty.Lub — Rust server network and gaming community", description: "Rusty.Lub EU Medium: classic vanilla Rust, connection address, wipe schedule and rules." },
  "/en/servers": { title: "Rusty.Lub Servers — Game Server Directory", description: "Browse the Rusty.Lub server network and choose a game server." },
  "/en/community": { title: "Official Rusty.Lub Platforms", description: "Official communities, website, game tools and Rusty.Lub contacts." },
  "/en/wipes": { title: "Wipes — Rusty.Lub Servers", description: "Planned wipe schedules for the Rusty.Lub server network." },
  "/en/rules": { title: "Rules — Rusty.Lub", description: "Fair play and community rules for Rusty.Lub." },
  "/en/support": { title: "Support — Rusty.Lub", description: "Answers to common questions and ways to contact Rusty.Lub." },
  "/en/privacy": { title: "Privacy Policy — Rusty.Lub", description: "Information about data processing on the Rusty.Lub website." },
  "/en/cookies": { title: "Cookie Policy — Rusty.Lub", description: "Which technical cookies the Rusty.Lub website uses and why." },
  "/en/terms": { title: "Terms of Use — Rusty.Lub", description: "Terms for using the Rusty.Lub website and services." },
  "/en/account": { title: "Player Account — Rusty.Lub", description: "Steam sign-in and Rusty.Lub player profile." },
  "/en/link": { title: "Account Linking — Rusty.Lub", description: "Link Steam and community accounts on Rusty.Lub." },
  "/en/leaderboards": { title: "Player Statistics — Rusty.Lub", description: "Rusty.Lub EU Medium player statistics for the current wipe, previous wipes and all time." },
  "/en/store": { title: "Store — Rusty.Lub", description: "Information about Rusty.Lub store availability." },
  "/en/store/vip": { title: "VIP Queue Pass — Rusty.Lub Store", description: "Priority access to the Rusty.Lub server queue and VIP Queue Pass checkout." },
  "/en/store/vip/success": { title: "Order received — Rusty.Lub", description: "VIP Queue Pass test checkout confirmation for the site owner." },
  "/en/store/discord-boosts": { title: "Discord Boosts — Rusty.Lub Store", description: "Order Discord boosts for the Rusty.Lub community." },
  "/en/clans": { title: "Clans — Rusty.Lub", description: "Create a clan, manage members, roles and invitations on Rusty.Lub." },
  "/en/giveaways": { title: "Giveaways — Rusty.Lub", description: "Rusty.Lub giveaway: four prizes, entry requirements and results on December 25 at 22:00 MSK." },
};

for (const server of SITE_CONFIG.servers) {
  const serverPath = "/servers/" + server.slug;
  pageMeta[serverPath] = { title: server.name + " — информация о сервере", description: "Параметры, онлайн, расписание вайпов и подключение к " + server.name + "." };
  pageMeta["/en" + serverPath] = { title: server.name + " — Server Details", description: "Server settings, live status, wipe schedule and connection details for " + server.name + "." };
}
function PageTitle({ title, subtitle }: { title: ReactNode; subtitle?: string }) {
  return <div className="section-heading page-heading"><div><h1>{title}</h1>{subtitle && <p className="page-lead">{subtitle}</p>}</div></div>;
}
function ServerAnnouncement() {
 return <article className="server-card" style={{ marginTop: 24 }}>
  <p className="eyebrow">RUSTY.LUB · ОБЪЯВЛЕНИЕ</p>
  <h2>Важное объявление для игроков</h2>
  <p>Подробности и актуальная информация опубликованы в официальном Telegram.</p>
  <a className="text-link" href="https://t.me/rustylub/58" target="_blank" rel="noreferrer">Читать объявление в Telegram</a>
 </article>;
}
function OwnerLeaderboard() {
 const [allowed, setAllowed] = useState<boolean | null>(null);
 useEffect(() => {
  let active = true;
  const unsubscribe = onAuthStateChanged(auth, (user) => {
   const check = async () => {
    try {
     if (!user) { if (active) setAllowed(false); return; }
     const token = await user.getIdToken();
     const response = await fetch((import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "") + "/auth/steam/profile", {
      headers: { Authorization: "Bearer " + token }, cache: "no-store",
     });
     if (!response.ok) throw new Error("owner_check_failed");
     const profile = await response.json() as { isOwner?: boolean };
     if (active) setAllowed(profile.isOwner === true);
    } catch { if (active) setAllowed(false); }
   };
   void check();
  });
  return () => { active = false; unsubscribe(); };
 }, []);
 if (allowed === null) return <div className="page-panel" role="status">Проверяем права доступа…</div>;
 if (!allowed) return <div className="server-card"><h2>Раздел временно закрыт</h2><p>Доступ к статистике игроков пока открыт только владельцу сайта.</p></div>;
 return <PlayerLeaderboard lang="ru" />;
}
function DiscordLink() { const config = usePublicSiteConfig(); return <a className="text-link" href={config?.contacts?.discord || "https://discord.gg/rustylub"} target="_blank" rel="noreferrer">Открыть Discord</a>; }
export function HomePage() {
 return <Home lang="ru" />;
}
export function ServersPage() {
 return <section className="content-section page-section page-servers">
  <PageTitle title={"Серверы"} subtitle="Один европейский сервер. Нажми «Играть», чтобы подключиться через Steam." />
  <ServerList lang="ru" />
  <ServerOverview server={SITE_CONFIG.server} lang="ru" />
  <ServerAnnouncement />
 </section>;
}
export function CommunityPage() {
 const config = usePublicSiteConfig();
 const contacts = config?.contacts;
 return <section className="content-section page-section page-community">
  <PageTitle title={"Официальные площадки"} subtitle="Все официальные каналы, контакты и инструменты Rusty.Lub в одном месте." />
  <div className="page-columns">
   <article className="server-card"><h2>Сообщества</h2>
    <p>Telegram — новости, объявления и важная информация.</p><a className="text-link" href={contacts?.telegram || "https://t.me/rustylub"} target="_blank" rel="noreferrer">Открыть Telegram</a>
    <p>Discord — общение игроков, новости и поддержка.</p><a className="text-link" href={contacts?.discord || "https://discord.gg/rustylub"} target="_blank" rel="noreferrer">Открыть Discord</a>
   </article>
   <article className="server-card"><h2>Сайт и инструменты</h2>
    <p>Информационный сайт Rusty.Lub.</p><a className="text-link" href="https://rusty-lub.online" target="_blank" rel="noreferrer">rusty-lub.online</a>
    <p>Калькулятор рейдов и игровые инструменты.</p><a className="text-link" href="https://rusty-lub.online/#raid">Калькулятор рейдов</a>
   </article>
   <article className="server-card"><h2>Контакты</h2>
    <p>Личные обращения в Discord: <strong>@s1mreyip</strong></p>
    <p>Официальный Discord-бот: <strong>Rusty.Lub#7033</strong></p>
    <p>Электронная почта: <a className="text-link" href={"mailto:" + "contact.rustylub@gmail.com"}>{contacts?.email || "contact.rustylub@gmail.com"}</a></p>
   </article>
   <article className="server-card">
    <p className="eyebrow">ДОПОЛНИТЕЛЬНАЯ ПЛОЩАДКА</p>
    <h2>Пополнение Steam</h2>
    <p>Для пополнения баланса Steam можно воспользоваться Telegram-магазином. В боте также доступны Telegram Stars, Premium и другие цифровые товары и услуги.</p>
    <a className="text-link" href="https://t.me/NoxoneShopbot" target="_blank" rel="noreferrer">Перейти в Telegram-магазин</a>
   </article>
  </div>
 </section>;
}
export function ServerDetailsPage({ slug = SITE_CONFIG.server.slug }: { slug?: string }) {
 const server = SITE_CONFIG.servers.find((item) => item.slug === slug) ?? SITE_CONFIG.server;
 return <ServerShowcase server={server} lang="ru" />;
}
export function WipesPage() {
 const config = usePublicSiteConfig();
 return <section className="content-section page-section page-wipes">
  <PageTitle title={"Расписание вайпов"} subtitle="Два вайпа в месяц на Rusty.Lub EU Medium." />
  <div className="page-columns">
   <div className="server-card">
    <h2>До следующего вайпа</h2>
    <NextWipe lang="ru" />
    <WipeCountdown lang="ru" />
   </div>
   <div><WipeDays lang="ru" /><a className="text-link" href={config?.contacts?.discord || "https://discord.gg/rustylub"} target="_blank" rel="noreferrer">Открыть Discord</a></div>
  </div>
   <UpcomingWipes lang="ru" />
   {!!config?.wipes?.length && <section className="content-section"><h2>История вайпов</h2><div className="server-card">{config.wipes.map((wipe) => <p key={wipe.wipeId}><strong>{wipe.label || (wipe.kind === "global" ? "Global wipe" : "Вайп карты")}</strong> — {wipe.startedAt ? new Date(wipe.startedAt).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" }) : "Дата не указана"}</p>)}</div></section>}
 </section>;
}
export function RulesPage() {
 return <section className="content-section page-section page-rules">
  <PageTitle title={"Правила сервера"} subtitle="Правила Rusty.Lub EU Medium. Играя на сервере, вы соглашаетесь соблюдать эти требования." />
  <div className="faq-section">
   <details open><summary>1. Запрещено намеренное использование багов</summary>
    <p>Запрещено намеренно использовать ошибки игры, сервера или его систем для получения преимущества, обхода ограничений или причинения вреда другим игрокам.</p>
    <ul><li>Запрещено дублировать предметы, ресурсы или сущности с помощью ошибок.</li><li>Запрещено использовать ошибки строительства, укрытия, перемещения, взаимодействия или боевой системы для получения нечестного преимущества.</li><li>Запрещено скрывать найденные уязвимости и продолжать ими пользоваться. Сообщите администрации о серьёзной ошибке.</li></ul>
   </details>
   <details><summary>2. Запрещён чрезмерный грифинг</summary>
    <p>PvP, рейды, разрушение построек в ходе игрового противостояния, захват территорий и обычная конкуренция разрешены. Запрещены действия, единственная или очевидная цель которых — лишить других игроков возможности нормально играть, без разумной игровой цели.</p>
    <ul><li>Запрещено намеренно блокировать доступ к общественным объектам и важным игровым зонам.</li><li>Запрещено систематически уничтожать или блокировать чужие игровые объекты без игровой причины, исключительно ради преследования игрока.</li><li>Запрещено использовать механики игры для постоянного срыва игрового процесса конкретных игроков вне обычного PvP и рейдов.</li></ul>
   </details>
   <details><summary>3. Запрещены дискриминация, спам и торговля за реальные деньги</summary>
    <ul><li>Запрещены расизм, разжигание ненависти, гомофобные высказывания и дискриминация по личным признакам.</li><li>Запрещены спам, флуд, повторяющиеся сообщения, злоупотребление заглавными буквами и засорение игрового чата.</li><li>Запрещены угрозы расправой, публикация чужих личных данных и целенаправленная травля.</li><li>Запрещена торговля игровыми предметами, ресурсами, аккаунтами или услугами за реальные деньги, а также реклама такой торговли.</li><li>Запрещено мошенничество при сделках и попытки обманом получить чужие предметы или ресурсы.</li></ul>
   </details>
   <details><summary>4. Запрещено перекрывать Outpost и общественные зоны</summary>
    <p>Запрещено полностью или частично блокировать доступ к Outpost, перекрывать входы, выходы, проходы и подъезды, мешать NPC и нормальному использованию монумента.</p>
    <p>Запрещено размещать постройки, ловушки, баррикады или другие объекты так, чтобы они препятствовали свободному доступу игроков к общественной инфраструктуре. Администрация вправе удалить такие объекты.</p>
   </details>
   <details><summary>5. Запрещены альтернативные аккаунты с EAC/Game Ban</summary>
    <p>Запрещено заходить на сервер с альтернативного аккаунта, если основной или связанный аккаунт имеет блокировку EAC или игровую блокировку, и использовать такой аккаунт для обхода ограничений.</p>
    <p>Запрещено обходить бан Rusty.Lub через другие аккаунты. Администрация может ограничить доступ связанным аккаунтам при наличии достаточных оснований считать, что ими обходят наказание.</p>
   </details>
   <details><summary>6. Запрещён стримснайпинг</summary>
    <p>Запрещено использовать трансляции, записи, зрительские сведения или сообщения третьих лиц для получения информации о текущем местоположении игрока и последующего преследования, нападения или вмешательства в его игру.</p>
    <p>Публичная трансляция сама по себе не отменяет это правило. Обычное столкновение с игроком в игровом мире нарушением не является.</p>
   </details>
   <details><summary>7. Электрические схемы и нагрузка на сервер</summary>
    <p>Отдельных лимитов на электрические схемы нет. Запрещено намеренно создавать конструкции или схемы, которые вызывают чрезмерную нагрузку, массовые зависания или мешают работе сервера.</p>
    <p>Если для поддержания стабильной работы потребуется ввести дополнительные технические ограничения, администрация заранее опубликует их в официальном Discord.</p>
   </details>
   <details><summary>8. Запрещена чрезмерная токсичность</summary>
    <p>Соревновательное общение и игровые подколы допустимы, пока они не переходят в систематическую травлю.</p>
    <ul><li>Запрещены постоянные персональные оскорбления, преследование и провокации одного и того же игрока.</li><li>Запрещены угрозы, унижение и целенаправленное создание враждебной атмосферы в чате или Discord.</li><li>Запрещено продолжать нежелательное общение после требования прекратить его.</li></ul>
   </details>
   <details><summary>9. Запрещены читы, скрипты и нечестное ПО</summary>
    <p>Запрещено использовать, хранить для использования или распространять читы и сторонние инструменты, дающие преимущество над другими игроками.</p>
    <ul><li>Запрещены aimbot, wallhack/ESP, recoil scripts, автоматизация стрельбы и другие средства изменения или автоматизации игрового поведения.</li><li>Запрещены макросы и скрипты, автоматизирующие действия или компенсирующие отдачу, если они дают игровое преимущество.</li><li>Запрещено использовать эксплойты, модифицированные клиенты и сторонние программы для обхода игровых ограничений или античита.</li></ul>
   </details>
   <details><summary>10. Административное вмешательство при проблемах производительности</summary>
    <p>Администрация вправе вмешаться, если постройки, объекты, ловушки, электрические схемы или иные действия создают чрезмерную нагрузку, вызывают серьёзные просадки производительности или угрожают стабильности сервера.</p>
    <ul><li>Администрация может попросить владельца изменить или уменьшить конструкцию.</li><li>При необходимости проблемные объекты могут быть отключены или удалены для восстановления стабильной работы.</li><li>В экстренной ситуации администрация может принять меры без предварительного уведомления, а затем объяснить причину.</li></ul>
   </details>
   <details><summary>11. Команды, альянсы и лимит игроков</summary>
    <ul><li>Максимальный размер одной команды — 12 игроков.</li><li>Альянсы между разными командами разрешены.</li><li>Запрещено скрывать фактический состав одной команды или обходить ограничения команды через дополнительные аккаунты и договорённости, если игроки фактически действуют как одна команда сверх лимита.</li><li>Разрешённые альянсы не дают права обходить другие правила сервера.</li></ul>
   </details>
   <details><summary>12. Наказания и обращения к администрации</summary>
    <p>За нарушения могут применяться предупреждение, временная блокировка, постоянная блокировка, удаление построек или предметов и другие меры, необходимые для защиты сервера и игроков.</p>
    <p>Мера зависит от тяжести нарушения, доказательств, последствий и повторности. Администрация рассматривает каждый случай отдельно. Попытка обойти наказание может привести к дополнительной блокировке.</p>
    <p>Если вы считаете решение ошибочным, подайте обращение через официальный Discord. Не публикуйте личные данные и не пытайтесь решать спор травлей или угрозами.</p>
   </details>
  </div>
  <p className="page-lead">Администрация может уточнять правила и публиковать дополнительные объявления в официальном Discord. Игрок обязан следить за актуальной редакцией.</p>
  <DiscordLink />
 </section>;
}
export function SupportPage() {
 const vipSaleActive = Date.now() < Date.parse(VIP_SALE_END_AT);
 return <section className="content-section page-section page-support"><PageTitle title={"Поддержка"} subtitle="Ответы на частые вопросы и контакты сообщества." /><div className="faq-section"><details open><summary>Как подключиться к серверу?</summary><p>Открой консоль Rust клавишей F1 и введи <code>{"client.connect " + SITE_CONFIG.server.address}</code>. Также можно подключиться через Steam по адресу сервера.</p></details><details><summary>Какие рейты и размер команды?</summary><p>Классические рейты {SITE_CONFIG.server.rates}, без игровых плагинов. Лимит одной команды — {SITE_CONFIG.server.teamLimit} игроков. Кланы и альянсы разрешены. Сервер рассчитан на {SITE_CONFIG.server.maxPlayers} игроков.</p></details><details><summary>Когда проходит вайп?</summary><p>Вайпы проходят дважды в месяц: в первый четверг месяца — Global wipe со сбросом чертежей вместе с обновлением игры, в третий четверг — Map wipe без сброса чертежей. Плановое время — 22:00 МСК. Переносы публикуются в Discord.</p></details><details><summary>Как связаться с администрацией?</summary><p>Напиши в официальном Discord или на почту contact.rustylub@gmail.com.</p></details><details><summary>Где посмотреть карту?</summary><p>На странице сервера или на главной: там ссылка на полную карту RustMaps.</p></details><details><summary>Как обжаловать наказание?</summary><p>Напиши в Discord или на почту, укажи SteamID64 и примерное время наказания.</p></details><details><summary>Есть ли донат?</summary><p>Предметы и ресурсы за деньги не продаются. В магазине только пропуск очереди на {vipSaleActive ? 14 : 10} дней за {vipSaleActive ? 150 : 180} ₽.</p></details></div><div className="contact-details"><a href="https://discord.gg/rustylub" target="_blank" rel="noreferrer">Discord</a><a href="mailto:contact.rustylub@gmail.com">contact.rustylub@gmail.com</a></div></section>;
}
export function PrivacyPage() {
 return <section className="content-section page-section">
  <PageTitle title={"Политика конфиденциальности"} subtitle="Какие данные мы обрабатываем и что с ними происходит." />
  <Privacy lang="ru" />
 </section>;
}
export function CookiesPage() {
 return <section className="content-section page-section">
  <PageTitle title={"Политика cookies"} subtitle="Что сайт сохраняет в вашем браузере." />
  <Cookies lang="ru" />
 </section>;
}
export function TermsPage() {
 return <section className="content-section page-section">
  <PageTitle title={"Пользовательское соглашение"} subtitle="Сайт, учётная запись, покупки и возврат." />
  <Terms lang="ru" />
 </section>;
}
export function AccountPage() {
 return <section className="content-section page-section">
  <PageTitle title={"Профиль игрока"} subtitle="Твой профиль Rusty.Lub, статистика и история игры." />
  <div className="page-account">
   <Suspense fallback={<div className="page-panel" role="status">Загрузка…</div>}><AccountPanel stats /></Suspense>
  </div>
 </section>;
}
export function LinkPage() {
 return <section className="content-section page-section">
  <PageTitle title={"Привязка аккаунтов"} subtitle="Управляй подключением Steam, Discord и Twitch." />
  <Suspense fallback={<div className="page-panel" role="status">Загрузка…</div>}><CommunityAccounts language="ru" /></Suspense>
 </section>;
}
export function LeaderboardsPage() {
 return <section className="content-section page-section"><PageTitle title={"Рейтинг игроков"} subtitle="Статистика с игрового сервера: текущий вайп, архив предыдущих вайпов и общие показатели за всё время." /><OwnerLeaderboard /></section>;
}
export function StorePage() {
 const vipSaleActive = Date.now() < Date.parse(VIP_SALE_END_AT);
 const vipDurationDays = vipSaleActive ? 14 : 10;
 return <section className="content-section page-section page-store">
  <PageTitle title={"Магазин"} subtitle="Услуги Rusty.Lub и сообщества." />
  <div className="store-layout">
   <a className="server-card store-product-card store-product-link store-vip-product" href="/store/vip">
    <div className="store-product-link-main">
     <div className="store-product-heading">
      <div className="store-product-title-group">
       <span className="store-product-icon store-vip-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M3 8l4.2 3.2L12 4l4.8 7.2L21 8l-2 11H5L3 8z" /><path d="M5 21h14" /></svg></span>
       <div><span className="store-product-eyebrow">RUSTY.LUB · SERVER ACCESS</span><h2>VIP Queue Pass</h2></div>
      </div>
      <span className="store-product-period">{vipDurationDays} дней</span>
     </div>
     <p className="store-product-description">Приоритетный вход в очередь Rusty.Lub, когда сервер заполнен. {vipDurationDays} дней доступа без автопродления.</p>
    </div>
    <div className="store-product-link-action">
     <span className="store-price-row store-product-link-prices">{vipSaleActive && <span className="store-price-old"><s>{VIP_PRICE_RUB}<small> ₽</small></s></span>}<span className="store-price-current">{vipSaleActive ? VIP_SALE_PRICE_RUB : VIP_PRICE_RUB}<small> ₽</small></span></span>
     <span className="btn btn-red">Купить</span>
    </div>
   </a>
   <a className="server-card store-product-card store-product-link store-discord-product" href="/store/discord-boosts">
    <div className="store-product-link-main">
     <div className="store-product-heading">
      <div className="store-product-title-group"><div><span className="store-product-eyebrow">RUSTY.LUB · COMMUNITY</span><h2>Discord Boosts</h2></div></div>
      <span className="store-product-period">1 месяц</span>
     </div>
     <p className="store-product-description">Поддержи Discord-сообщество бустами. Выбери количество и подтверди нужный сервер перед оплатой.</p>
    </div>
    <div className="store-product-link-action">
     <span className="store-product-period">От 2 бустов</span>
     <span className="btn btn-red">Выбрать</span>
    </div>
   </a>
  </div>
 </section>;
}
export function StoreVipPage() {
 const vipSaleActive = Date.now() < Date.parse(VIP_SALE_END_AT);
 const vipDurationDays = vipSaleActive ? 14 : 10;
 return <section className="content-section page-section page-store-detail">
  <PageTitle title={"Оформление VIP Queue Pass"} subtitle="Приоритетный вход в очередь сервера Rusty.Lub." />
  <div className="store-detail-layout">
   <a className="text-link store-back-link" href="/store">← Назад в магазин</a>
   <div className="server-card store-product-card store-detail-card store-vip-product">
    <div className="store-product-heading">
     <div className="store-product-title-group">
      <span className="store-product-icon store-vip-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M3 8l4.2 3.2L12 4l4.8 7.2L21 8l-2 11H5L3 8z" /><path d="M5 21h14" /></svg></span>
      <div><span className="store-product-eyebrow">RUSTY.LUB · SERVER ACCESS</span><h2>VIP Queue Pass</h2></div>
     </div>
     <span className="store-product-period">{vipDurationDays} дней</span>
    </div>
    <div className="store-price-row"><span className="store-price-current">{vipSaleActive ? VIP_SALE_PRICE_RUB : VIP_PRICE_RUB}<small>₽</small></span>{vipSaleActive && <span className="store-price-old"><s>{VIP_PRICE_RUB}<small>₽</small></s><em>СКИДКА ДО 14 ЯНВАРЯ</em></span>}</div>
    <p className="store-product-description">Приоритетный вход в очередь Rusty.Lub, когда сервер заполнен. Пропуск действует {vipDurationDays} дней и помогает быстрее попасть на сервер в часы высокой нагрузки.</p>
    <ul>
     <li>{vipDurationDays} дней доступа без автопродления.</li>
     <li><strong className="store-vip-chat-highlight">Жёлтый ник</strong> в игровом чате — тебя легко отличить от других игроков.</li>
     <li>Не даёт игровых преимуществ.</li>
     <li>Свободное место на сервере не гарантируется.</li>
    </ul>
    <p className="store-terms-link"><a className="text-link" href="/terms">Условия покупки и возврата</a></p>
    <Suspense fallback={<div className="page-panel" role="status">Загрузка…</div>}><AccountPanel storeMode /></Suspense>
   </div>
  </div>
 </section>;
}
export function StoreVipSuccessPage({ language = "ru" }: { language?: "ru" | "en" }) {
 const en = language === "en";
 const [access, setAccess] = useState<"checking" | "allowed" | "denied">("checking");
 const [orderId, setOrderId] = useState("");
 const [order, setOrder] = useState<{ status?: string; vipStatus?: string; product?: string; isTest?: boolean } | null>(null);
 useEffect(() => {
  const params = new URLSearchParams(window.location.search);
  const id = params.get("orderId") || "";
  setOrderId(id);
  if (params.get("test") !== "1" || !/^[0-9a-f-]{36}$/i.test(id)) {
   setAccess("denied");
   return;
  }
  let active = true;
  const apiBase = (import.meta.env.VITE_API_BASE_URL?.trim() || "https://rustylub-auth.onrender.com").replace(/\/$/, "");
  const unsubscribe = onAuthStateChanged(auth, (user) => {
   if (!user) { if (active) setAccess("denied"); return; }
   void user.getIdToken().then(async (token) => {
    const headers = { Authorization: "Bearer " + token };
    const [profileResponse, ordersResponse] = await Promise.all([
     fetch(apiBase + "/auth/steam/profile", { headers, cache: "no-store" }),
     fetch(apiBase + "/me/orders?limit=30", { headers, cache: "no-store" }),
    ]);
    if (!profileResponse.ok || !ordersResponse.ok) throw new Error("order_verification_failed");
    const [profile, orderData] = await Promise.all([profileResponse.json(), ordersResponse.json()]);
    const matchingOrder = Array.isArray(orderData.orders)
     ? orderData.orders.find((item: { id?: string }) => item.id === id) || null : null;
    if (active) {
     if (profile.isOwner === true && matchingOrder) {
      setOrder(matchingOrder);
      setAccess("allowed");
     } else setAccess("denied");
    }
   }).catch(() => { if (active) setAccess("denied"); });
  });
  return () => { active = false; unsubscribe(); };
 }, []);
 const deliveryStatus = order?.vipStatus || "grant_pending";
 const deliveryLabel: Record<string, [string, string]> = {
  grant_pending: ["Передаём VIP на сервер", "Sending VIP to the server"],
  retry_pending: ["Повторяем выдачу VIP", "Retrying VIP delivery"],
  active: ["VIP активен", "VIP is active"],
  delivery_review_required: ["Требуется проверка", "Review required"],
  expired: ["Срок VIP истёк", "VIP has expired"],
 };
 const deliveryText = deliveryLabel[deliveryStatus] || [deliveryStatus, deliveryStatus];
 if (access === "checking") return <section className="content-section page-section"><PageTitle title={en ? "Checking order" : "Проверяем заказ"} subtitle={en ? "Verifying the order in your account…" : "Проверяем заказ в личном кабинете…"} /><div className="page-panel" role="status">{en ? "Please wait…" : "Подожди…"}</div></section>;
 if (access !== "allowed") return <section className="content-section page-section"><PageTitle title={en ? "Order not found" : "Заказ не найден"} subtitle={en ? "The order could not be verified for this account." : "Не удалось подтвердить заказ для этого аккаунта."} /><a className="btn btn-red" href={en ? "/en/store/vip" : "/store/vip"}>{en ? "Back to VIP Queue Pass" : "Вернуться к VIP Queue Pass"}</a></section>;
 const orderHref = (en ? "/en/account" : "/account") + "?orderId=" + encodeURIComponent(orderId) + "#order-" + encodeURIComponent(orderId);
 const supportHref = (en ? "/en/account" : "/account") + "?orderId=" + encodeURIComponent(orderId) + "&support=1#order-support";
 return <section className="content-section page-section vip-success-page">
  <article className="vip-success-card">
   <div className="vip-success-heading">
    <div className="vip-success-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="m5 12.5 4.2 4.2L19 7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/></svg></div>
    <div><p className="eyebrow">RUSTY.LUB · STORE</p><p className="vip-success-kicker">{en ? "VIP QUEUE PASS" : "VIP QUEUE PASS"}</p></div>
   </div>
   <h1>{en ? "Your order is confirmed" : "Заказ оформлен"}</h1>
   <p className="vip-success-lead">{en ? "Thank you for supporting Rusty.Lub." : "Спасибо за поддержку Rusty.Lub."}</p>
   <div className="vip-success-promo"><span>{en ? "VIP QUEUE PASS" : "VIP QUEUE PASS"}</span><strong>{en ? "Priority access to the Rusty.Lub server queue." : "Приоритетный вход в очередь на сервер Rusty.Lub."}</strong><p>{en ? "Your order has been received and the VIP delivery process has started." : "Мы получили заказ и запустили процесс выдачи VIP."}</p></div>
   <div className="vip-success-details">
    <div><span>{en ? "Order status" : "Статус заказа"}</span><strong>{order?.isTest ? (en ? "Test order" : "Тестовый заказ") : (order?.status || "—")}</strong></div>
    <div><span>{en ? "VIP delivery" : "Выдача VIP"}</span><strong>{deliveryText[en ? 1 : 0]}</strong></div>
    <div className="vip-success-order-id"><span>{en ? "Order number" : "Номер заказа"}</span><code>{orderId}</code></div>
   </div>
   <p className="vip-success-processing">{en ? "Delivery usually takes up to 15 minutes. You can check the current status in your account." : "Обычно выдача занимает до 15 минут. Текущий статус всегда можно проверить в личном кабинете."}</p>
   <div className="vip-success-actions">
    <a className="btn btn-red" href={orderHref}>{en ? "Open this order" : "Открыть заказ"}</a>
    <a className="btn btn-ghost" href={supportHref}>{en ? "Report a problem" : "Сообщить о проблеме"}</a>
   </div>
   <p className="vip-success-test-note">{en ? "Owner test checkout. No real payment was made." : "Тестовое оформление владельца сайта. Реальная оплата не производилась."}</p>
  </article>
 </section>;
}

export function StoreDiscordBoostsPage() {
 return <section className="content-section page-section">
  <PageTitle title={"Оформление Discord Boosts"} subtitle="Поддержка Discord-сообщества Rusty.Lub." />
  <div className="store-detail-layout">
   <a className="text-link store-back-link" href="/store">← Назад в магазин</a>
   <DiscordBoostCheckout />
  </div>
 </section>;
}

export function NotFoundPage() {
 return <section className="content-section page-section"><PageTitle title={"Страница не найдена"} subtitle="Такого адреса нет на сайте Rusty.Lub." /><a className="btn btn-red" href="/">На главную</a></section>;
}
