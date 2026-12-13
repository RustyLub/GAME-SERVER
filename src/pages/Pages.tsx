import { lazy, Suspense, type ReactNode } from "react";
import { SITE_CONFIG, formatNextWipe } from "../config/site";
import { ConnectBox, Home, IslandMap, NextWipe, ServerFacts, ServerList } from "../components/Server";

import OnlineCount from "../components/OnlineCount";
import PlayerLeaderboard from "../components/PlayerLeaderboard";
const AccountPanel = lazy(() => import("../AccountPanel"));

export const pageMeta: Record<string, { title: string; description: string }> = {
  "/": { title: "Rusty.Lub — сеть серверов Rust и игровое сообщество", description: "Сервер Rusty.Lub EU Medium: классический Rust x1, адрес подключения, расписание вайпов и правила." },
  "/servers": { title: "Серверы Rusty.Lub — каталог игровых серверов", description: "Каталог серверов проекта Rusty.Lub. Сравните режимы и выберите игровой сервер." },
  "/wipes": { title: "Вайпы серверов Rusty.Lub", description: "Расписание плановых вайпов игровых серверов сети Rusty.Lub." },
  "/rules": { title: "Правила — Rusty.Lub", description: "Правила честной игры и поведения в сообществе Rusty.Lub." },
  "/support": { title: "Поддержка — Rusty.Lub", description: "Ответы на вопросы и способы связаться с командой Rusty.Lub." },
  "/privacy": { title: "Политика конфиденциальности — Rusty.Lub", description: "Информация об обработке данных на сайте Rusty.Lub." },
  "/cookies": { title: "Политика cookies — Rusty.Lub", description: "Какие технические cookies использует сайт Rusty.Lub и зачем." },
  "/terms": { title: "Условия использования — Rusty.Lub", description: "Условия использования сайта и сервисов Rusty.Lub." },
  "/account": { title: "Личный кабинет — Rusty.Lub", description: "Вход через Steam и профиль игрока Rusty.Lub." },
  "/link": { title: "Привязка аккаунтов — Rusty.Lub", description: "Связь игровых и community-аккаунтов Rusty.Lub." },
  "/leaderboards": { title: "Статистика игроков — Rusty.Lub", description: "Рейтинг игроков Rusty.Lub EU Medium за текущий вайп, прошлые вайпы и всё время." },
  "/store": { title: "VIP Queue Pass — Магазин Rusty.Lub", description: "Разовый VIP Queue Pass на 7 дней для игровых серверов Rusty.Lub." },
  "/en": { title: "Rusty.Lub — Rust server network and gaming community", description: "Rusty.Lub EU Medium: classic vanilla Rust, connection address, wipe schedule and rules." },
  "/en/servers": { title: "Rusty.Lub Servers — Game Server Directory", description: "Browse the Rusty.Lub server network and choose a game server." },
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
};

for (const server of SITE_CONFIG.servers) {
  const serverPath = "/servers/" + server.slug;
  pageMeta[serverPath] = { title: server.name + " — информация о сервере", description: "Параметры, онлайн, расписание вайпов и подключение к " + server.name + "." };
  pageMeta["/en" + serverPath] = { title: server.name + " — Server Details", description: "Server settings, live status, wipe schedule and connection details for " + server.name + "." };
}
function PageTitle({ title, subtitle }: { title: ReactNode; subtitle?: string }) {
  return <div className="section-heading page-heading"><div><h1>{title}</h1>{subtitle && <p className="page-lead">{subtitle}</p>}</div></div>;
}
function Panel({ children }: { children: ReactNode }) { return <div className="server-card page-panel">{children}</div>; }
function DiscordLink() { return <a className="text-link" href="https://discord.gg/rustylub" target="_blank" rel="noreferrer">Открыть Discord</a>; }
export function HomePage() {
 return <Home lang="ru" />;
}
export function ServersPage() {
 return <section className="content-section page-section">
  <PageTitle title={"Серверы"} subtitle="Выбирай игровой мир по режиму и особенностям. Список будет расширяться вместе с проектом." />
  <ServerList lang="ru" />
 </section>;
}
export function ServerDetailsPage({ slug = SITE_CONFIG.server.slug }: { slug?: string }) {
 const server = SITE_CONFIG.servers.find((item) => item.slug === slug) ?? SITE_CONFIG.server;
 return <section className="content-section page-section"><div className="page-heading"><h1>{server.name}</h1><p className="page-lead">{"Параметры, дата вайпа и как зайти."}</p></div><div className="split"><div><OnlineCount id={server.battlemetricsId} host={server.host} lang="ru" /><ConnectBox server={server} lang="ru" /><NextWipe lang="ru" /><ServerFacts server={server} lang="ru" /></div><IslandMap lang="ru" /></div></section>;
}
export function WipesPage() {
 const wipe = formatNextWipe("ru-RU");
 return <section className="content-section page-section"><PageTitle title={"Расписание вайпов"} subtitle="Расписание плановых вайпов игровых серверов сети Rusty.Lub." /><div className="wipe-schedule-list">{SITE_CONFIG.servers.map((server) => <div className="wipe-panel" key={server.id}><div className="wipe-panel-top"><span>{server.name}</span><span className="calendar-mark">МСК</span></div><div className="wipe-date"><strong>{wipe.date.replace(/\s?г\.$/, "")}</strong><span>{wipe.time.replace("MSK", "МСК")}</span></div><div className="wipe-panel-bottom"><span>{wipe.kind === "global" ? "Global wipe — сброс чертежей" : "Map wipe — без сброса чертежей"}</span></div></div>)}</div><p className="page-lead">Время указано по Москве. Если Facepunch переносит обновление или администрация меняет расписание, актуальное объявление публикуется в Discord.</p><DiscordLink /></section>;
}
export function RulesPage() {
 return <section className="content-section page-section">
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
    <p>Специальные ограничения электрических схем Rustoria относятся к их Long-серверам и не переносятся автоматически на Rusty.Lub EU Medium. На нашем сервере запрещено только намеренно создавать конструкции или схемы, которые вызывают чрезмерную нагрузку, массовые зависания или мешают работе сервера.</p>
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
 return <section className="content-section page-section"><PageTitle title={"Поддержка"} subtitle="Ответы на частые вопросы и контакты сообщества." /><div className="faq-section"><details open><summary>Как подключиться к серверу?</summary><p>Открой консоль Rust клавишей F1 и введи <code>{"client.connect " + SITE_CONFIG.server.address}</code>. Также можно подключиться через Steam по адресу сервера.</p></details><details><summary>Какие рейты и размер команды?</summary><p>Классические рейты {SITE_CONFIG.server.rates}, без доната и игровых плагинов. Лимит одной команды — {SITE_CONFIG.server.teamLimit} игроков. Кланы и альянсы разрешены. Сервер рассчитан на {SITE_CONFIG.server.maxPlayers} игроков.</p></details><details><summary>Когда проходит вайп?</summary><p>Вайпы проходят дважды в месяц: 7-го числа — Global wipe со сбросом чертежей, 24-го — Map wipe без сброса чертежей. Плановое время — 22:00 МСК. Переносы публикуются в Discord.</p></details><details><summary>Как связаться с администрацией?</summary><p>Напиши в официальном Discord или на почту rusty.lub-slq@inbox.ru.</p></details></div><div className="contact-details"><a href="https://discord.gg/rustylub" target="_blank" rel="noreferrer">Discord</a><a href="mailto:rusty.lub-slq@inbox.ru">rusty.lub-slq@inbox.ru</a></div></section>;
}
export function PrivacyPage() {
 return <section className="content-section page-section"><PageTitle title={"Политика конфиденциальности"} subtitle="Информация о данных, используемых сайтом Rusty.Lub." /><h3>1. Общие положения</h3><p className="page-lead">Сайт Rusty.Lub предоставляет информацию о игровом сервере и сообществе. При использовании функций сайта могут обрабатываться технические данные и сведения профиля Steam, необходимые для авторизации и работы личного кабинета.</p><h3>2. Авторизация через Steam</h3><p className="page-lead">Вход выполняется через Steam OpenID. Сайт не запрашивает пароль Steam. Для идентификации аккаунта используется SteamID64 и доступные публичные данные профиля.</p><h3>3. Хранение и безопасность</h3><p className="page-lead">Данные аккаунта обрабатываются для предоставления функций личного кабинета. Не передавай третьим лицам ссылки входа и коды авторизации.</p><h3>4. Discord и данные профиля</h3><p className="page-lead">Если пользователь по собственной инициативе связывает Discord, обрабатываются Discord ID, имя пользователя и публичный URL аватара. OAuth-токен используется только для получения подтверждённого профиля и не сохраняется после привязки.</p><h3>5. Платежи и заказы</h3><p className="page-lead">При покупке VIP Queue Pass обрабатываются SteamID64, идентификатор заказа, идентификатор и статус транзакции Platega, сумма, валюта и даты операций. Платёжные реквизиты карты сайт не получает и не хранит: их обрабатывает платёжный провайдер. Для поля идентификатора покупателя провайдеру передаётся псевдонимный идентификатор на основе SteamID64 в формате, предусмотренном API; это не адрес личной электронной почты пользователя.</p><h3>6. Cookies и технические данные</h3><p className="page-lead">Необходимые краткоживущие защищённые cookies используются только для защиты Steam и Discord OAuth от CSRF. Аналитика и рекламные cookies не используются. Если они будут подключены в будущем, до их установки будет добавлен механизм получения согласия.</p><p className="page-lead">Число игроков и карта сервера загружаются напрямую из BattleMetrics и RustMaps: при открытии страницы эти сервисы получают IP-адрес и технические данные браузера.</p><h3>7. Статистика игроков</h3><p className="page-lead">Для публичного рейтинга игрового сервера обрабатываются SteamID64, игровой ник, убийства, смерти, игровое время и суммарное количество собранных ресурсов. Эти показатели публикуются в рейтинге за текущий вайп, прошлые вайпы и за всё время. Сбор начинается после установки серверного модуля статистики.</p><h3>8. Контакты и права</h3><p className="page-lead">По вопросам обработки данных, запросам на доступ или удаление обращайтесь: rusty.lub-slq@inbox.ru. Данные могут сохраняться дольше только в объёме, необходимом для исполнения договора, безопасности и обязательных требований закона.</p><p className="page-lead">Сайт и сервер являются независимым неофициальным проектом и не связаны с Facepunch Studios.</p></section>;
}
export function CookiesPage() {
 return <section className="content-section page-section"><PageTitle title={"Политика cookies"} subtitle="Какие файлы cookie использует сайт Rusty.Lub." /><h3>1. Что такое cookies</h3><p className="page-lead">Cookies — небольшие данные, которые браузер сохраняет по запросу сайта. На сайте они используются для технической работы отдельных функций, а не для рекламного профилирования.</p><h3>2. Какие cookies используются</h3><div className="server-card page-panel"><p><strong>rustylub_steam_state</strong> — кратковременная проверка состояния Steam OpenID при входе. Срок: до 5 минут. Путь: /auth/steam.</p><p><strong>rustylub_discord_state</strong> — кратковременная проверка состояния Discord OAuth при привязке аккаунта. Срок: до 5 минут. Путь: /auth/discord.</p><p>В production эти cookies имеют атрибуты HttpOnly, Secure и SameSite=Lax. После завершения соответствующего OAuth callback cookie удаляется.</p></div><h3>3. Аналитика и реклама</h3><p className="page-lead">В проверенном исходном коде сайта не обнаружены аналитические или рекламные cookies. Мы не заявляем об использовании таких технологий. Если они будут добавлены, сведения об их назначении и сроках будут обновлены до запуска.</p><h3>4. Управление cookies</h3><p className="page-lead">Необходимые OAuth cookies создаются только при запуске соответствующего входа или привязки аккаунта. Их отключение может сделать эти функции недоступными. Вы можете удалить cookies в настройках браузера; при следующем использовании входа необходимые cookies могут быть созданы снова.</p><h3>5. Контакт</h3><p className="page-lead">По вопросам cookies и обработки данных: rusty.lub-slq@inbox.ru. Эта страница описывает cookies и не заменяет Политику обработки персональных данных.</p><p className="page-lead">Последнее обновление: 27 ноября 2026 года. Описание основано на проверке исходного кода; перед production-релизом требуется проверка фактических cookies всех доменов и внешних скриптов.</p><a className="text-link" href="/privacy">Политика конфиденциальности</a></section>;
}
export function TermsPage() {
 return <section className="content-section page-section"><PageTitle title={"Условия использования"} subtitle="Условия использования сайта Rusty.Lub." /><h3>1. Назначение сайта</h3><p className="page-lead">Сайт публикует информацию о Rusty.Lub EU Medium, расписании вайпов и сообществе, а также предоставляет доступ к доступным функциям личного кабинета.</p><h3>2. Аккаунт</h3><p className="page-lead">Авторизация на сайте выполняется через Steam. Пользователь отвечает за безопасность своего Steam-аккаунта и соблюдение правил Steam.</p><h3>3. Игровой сервер</h3><p className="page-lead">Доступность сервера, расписание вайпов и игровые параметры могут изменяться. Актуальные объявления публикуются в официальном Discord.</p><h3>4. Покупки и VIP Queue Pass</h3><p className="page-lead">Если магазин активирован, пользователь может приобрести разовый VIP Queue Pass сроком на 7 суток. Пропуск даёт только штатное право пропуска очереди подключения и не предоставляет игровые предметы, ресурсы, повышенные рейты или гарантированный свободный слот. Цена в рублях отображается в личном кабинете до перехода к оплате. Срок начинается после подтверждения оплаты и фактической выдачи права сервером. Автоматического продления и повторных списаний нет.</p><h3>5. Оплата, отмена и возврат</h3><p className="page-lead">Оплата проводится через Platega. Заказ считается оплаченным только после серверного подтверждения провайдера. Для отмены неоплаченного заказа не требуется отдельное действие: он истекает по сроку платёжной формы. Запрос на возврат оплаченного заказа направляется на rusty.lub-slq@inbox.ru с номером заказа и SteamID64. Возврат рассматривается с учётом фактически оказанной части услуги, документально подтверждённых расходов и обязательных прав потребителя по применимому законодательству. Если оплаченный пропуск не выдан из-за технической ошибки, пользователь вправе запросить полный возврат.</p><h3>6. Ограничения</h3><p className="page-lead">Проект неофициальный, не связан с Facepunch Studios и не является её партнёром. Доступность игрового сервера зависит от работы RustDedicated, Steam, хостинга и сети. Администрация не обещает постоянную доступность сервера или неизменность расписания.</p><h3>7. Обратная связь</h3><p className="page-lead">По вопросам использования сайта и заказов: rusty.lub-slq@inbox.ru.</p></section>;
}
export function AccountPage() {
 return <section className="account-band page-account"><div><h1>Личный кабинет</h1><p>Войди через Steam. При первом входе профиль Rusty.Lub создаётся автоматически. Других способов регистрации нет.</p></div><Suspense fallback={<div className="page-panel" role="status">ЗАГРУЗКА ЛИЧНОГО КАБИНЕТА…</div>}><AccountPanel /></Suspense></section>;
}
export function LinkPage() {
 return <section className="content-section page-section"><PageTitle title={"Привязка аккаунтов"} subtitle="Войди через Steam, затем привяжи Discord к своему профилю Rusty.Lub." /><Suspense fallback={<div className="page-panel" role="status">ЗАГРУЗКА…</div>}><AccountPanel /></Suspense></section>;
}
export function LeaderboardsPage() {
 return <section className="content-section page-section"><PageTitle title={"Рейтинг игроков"} subtitle="Статистика с игрового сервера: текущий вайп, архив предыдущих вайпов и общие показатели за всё время." /><PlayerLeaderboard lang="ru" /></section>;
}
export function StorePage() {
 return <section className="content-section page-section"><PageTitle title={"Магазин"} subtitle="VIP Queue Pass — разовый пропуск на 7 дней." /><Panel><h2>VIP Queue Pass на 7 дней</h2><p className="page-lead">Пропуск использует штатное право Rust на пропуск очереди. Сервер остаётся строго Vanilla: никаких Carbon, Oxide или других плагинов. Он не даёт предметы, ресурсы, повышенные рейты или гарантированный свободный слот. Срок действия начинается после подтверждения оплаты и выдачи права.</p><Suspense fallback={<div className="page-panel" role="status">ЗАГРУЗКА…</div>}><AccountPanel /></Suspense></Panel></section>;
}
export function NotFoundPage() {
 return <section className="content-section page-section"><PageTitle title={"Страница не найдена"} subtitle="Такого адреса нет на сайте Rusty.Lub." /><a className="btn btn-red" href="/">На главную</a></section>;
}
