import { lazy, Suspense, type ReactNode } from "react";
import { SITE_CONFIG, formatNextWipe } from "../config/site";
import { ConnectBox, Home, IslandMap, NextWipe, ServerFacts, ServerList } from "../components/Server";

import OnlineCount from "../components/OnlineCount";
import PlayerLeaderboard from "../components/PlayerLeaderboard";
const AccountPanel = lazy(() => import("../AccountPanel"));

const title = (heading: ReactNode, subtitle?: string) => (
  <div className="section-heading page-heading"><div><h1>{heading}</h1>{subtitle && <p className="page-lead">{subtitle}</p>}</div></div>
);
const panel = (children: ReactNode) => <div className="server-card page-panel">{children}</div>;
const discord = <a className="text-link" href="https://discord.gg/rustylub" target="_blank" rel="noreferrer">Open Discord</a>;
export function HomePageEn() {
 return <Home lang="en" />;
}
export function ServersPageEn() {
 return <section className="content-section page-section">
  {title("Servers","Choose a game world by its mode and features. The directory will grow with the project.")}
  <ServerList lang="en" />
 </section>;
}
export function ServerDetailsPageEn({ slug = SITE_CONFIG.server.slug }: { slug?: string }) {
 const server = SITE_CONFIG.servers.find((item) => item.slug === slug) ?? SITE_CONFIG.server;
 return <section className="content-section page-section"><div className="page-heading"><h1>{server.name}</h1><p className="page-lead">{"Settings, wipe date and how to join."}</p></div><div className="split"><div><OnlineCount id={server.battlemetricsId} host={server.host} lang="en" /><ConnectBox server={server} lang="en" /><NextWipe lang="en" /><ServerFacts server={server} lang="en" /></div><IslandMap lang="en" /></div></section>;
}
export function WipesPageEn() {
 const wipe = formatNextWipe("en-GB");
 return <section className="content-section page-section">{title("Wipe schedule","Planned wipe schedules for the Rusty.Lub server network.")}<div className="wipe-schedule-list">{SITE_CONFIG.servers.map((server) => <div className="wipe-panel" key={server.id}><div className="wipe-panel-top"><span>{server.name}</span><span className="calendar-mark">MSK</span></div><div className="wipe-date"><strong>{wipe.date}</strong><span>{wipe.time}</span></div><div className="wipe-panel-bottom"><span>{wipe.kind === "global" ? "Global wipe — blueprints reset" : "Map wipe — blueprints retained"}</span></div></div>)}</div><p className="page-lead">The time is shown in Moscow time. If Facepunch moves an update or the administration changes the schedule, the latest announcement will be posted on Discord.</p>{discord}</section>;
}
export function RulesPageEn() {
 return <section className="content-section page-section">
  {title("Server rules","Rules for Rusty.Lub EU Medium. By playing on the server, you agree to follow these requirements.")}
  <div className="faq-section">
   <details open><summary>1. No intentional bug abuse</summary>
    <p>Intentionally exploiting bugs in the game, server or its systems to gain an advantage, bypass restrictions or harm other players is prohibited.</p>
    <ul><li>Do not duplicate items, resources or entities through bugs.</li><li>Do not exploit building, hiding, movement, interaction or combat bugs for an unfair advantage.</li><li>Do not conceal a discovered vulnerability and continue exploiting it. Report serious issues to the administration.</li></ul>
   </details>
   <details><summary>2. No excessive griefing</summary>
    <p>PvP, raiding, destroying structures as part of normal gameplay, territorial conflict and competition are allowed. Actions whose sole or obvious purpose is to prevent others from playing normally, without a reasonable gameplay purpose, are prohibited.</p>
    <ul><li>Do not intentionally block access to public facilities or important areas.</li><li>Do not systematically destroy or obstruct another player's objects without a gameplay reason, solely to harass them.</li><li>Do not use game mechanics to continually disrupt a specific player's experience outside normal PvP and raiding.</li></ul>
   </details>
   <details><summary>3. No discrimination, spam or real-money trading</summary>
    <ul><li>Racism, hate speech, homophobic remarks and discrimination based on personal characteristics are prohibited.</li><li>Spam, flooding, repetitive messages, excessive caps and disruption of in-game chat are prohibited.</li><li>Threats of real-world violence, sharing another person's private information and targeted harassment are prohibited.</li><li>Trading in-game items, resources, accounts or services for real money, or advertising such trades, is prohibited.</li><li>Scamming or attempting to obtain another player's items or resources through deception is prohibited.</li></ul>
   </details>
   <details><summary>4. Do not block off Outpost or public areas</summary>
    <p>Do not fully or partially block access to Outpost, its entrances, exits, paths or vehicle access, or interfere with NPCs and normal monument use.</p>
    <p>Do not place buildings, traps, barricades or other objects that prevent players from freely using public infrastructure. The administration may remove such objects.</p>
   </details>
   <details><summary>5. No alternate accounts with EAC/Game Bans</summary>
    <p>Do not join using an alternate account if your main or linked account has an EAC or game ban, or use an alternate account to evade restrictions.</p>
    <p>Evading a Rusty.Lub ban through other accounts is prohibited. The administration may restrict linked accounts where there are sufficient grounds to believe they are being used to evade a punishment.</p>
   </details>
   <details><summary>6. No streamsniping</summary>
    <p>Do not use live streams, recordings, viewer information or third-party messages to locate a player's current position and then pursue, attack or interfere with them in-game.</p>
    <p>A public stream does not make streamsniping acceptable. An ordinary encounter with a player in the game world is not a violation.</p>
   </details>
   <details><summary>7. Electricity and server load</summary>
    <p>Rustoria's special electricity restrictions apply to its Long servers and are not automatically imposed on Rusty.Lub EU Medium. On our server, the prohibited conduct is intentionally creating structures or circuits that cause excessive load, major freezes or interfere with server operation.</p>
    <p>If additional technical limits become necessary to keep the server stable, the administration will announce them in the official Discord in advance.</p>
   </details>
   <details><summary>8. No excessive toxicity</summary>
    <p>Competitive communication and in-game banter are acceptable as long as they do not turn into persistent harassment.</p>
    <ul><li>Repeated personal abuse, stalking and targeted provocation of the same player are prohibited.</li><li>Threats, humiliation and deliberately creating a hostile atmosphere in chat or Discord are prohibited.</li><li>Do not continue unwanted contact after being asked to stop.</li></ul>
   </details>
   <details><summary>9. No cheating, scripting or unfair software</summary>
    <p>Using, keeping for use or distributing cheats and third-party tools that provide an unfair advantage is prohibited.</p>
    <ul><li>Aimbots, wallhacks/ESP, recoil scripts, automated shooting and other tools that alter or automate gameplay are prohibited.</li><li>Macros and scripts that automate actions or compensate for recoil in a way that provides an advantage are prohibited.</li><li>Using exploits, modified clients or third-party programs to bypass game restrictions or anti-cheat is prohibited.</li></ul>
   </details>
   <details><summary>10. Administrative intervention for performance issues</summary>
    <p>The administration may intervene if buildings, objects, traps, electrical circuits or other actions create excessive load, cause serious performance drops or threaten server stability.</p>
    <ul><li>The owner may be asked to modify or reduce a structure.</li><li>Problematic objects may be disabled or removed when necessary to restore stability.</li><li>In an emergency, the administration may act without prior notice and explain the reason afterwards.</li></ul>
   </details>
   <details><summary>11. Teams, alliances and player limit</summary>
    <ul><li>A single team is limited to 12 players.</li><li>Alliances between different teams are allowed.</li><li>Do not conceal a team's actual size or bypass the team limit through alternate accounts or agreements when players are effectively operating as one team beyond the limit.</li><li>Allowed alliances do not permit players to bypass any other server rule.</li></ul>
   </details>
   <details><summary>12. Punishments and contacting the administration</summary>
    <p>Violations may result in a warning, temporary ban, permanent ban, removal of structures or items, or other measures needed to protect the server and its players.</p>
    <p>The response depends on the severity of the violation, evidence, impact and whether it is repeated. Each case is reviewed individually. Attempting to evade a punishment may result in an additional ban.</p>
    <p>If you believe a decision is incorrect, submit an appeal through the official Discord. Do not publish private information or attempt to resolve disputes through harassment or threats.</p>
   </details>
  </div>
  <p className="page-lead">The administration may clarify these rules and publish additional announcements in the official Discord. Players are responsible for keeping up with the current version.</p>
  {discord}
 </section>;
}
export function SupportPageEn() {
 return <section className="content-section page-section">{title("Support","Answers to common questions and ways to contact the community.")}<div className="faq-section"><details open><summary>How do I connect to the server?</summary><p>Open the Rust console with F1 and enter <code>{"client.connect " + SITE_CONFIG.server.address}</code>. You can also connect through Steam.</p></details><details><summary>What are the rates and team size?</summary><p>Classic {SITE_CONFIG.server.rates} rates, no donations or gameplay plugins. A single team is limited to {SITE_CONFIG.server.teamLimit} players. Clans and alliances are allowed. The server has {SITE_CONFIG.server.maxPlayers} slots.</p></details><details><summary>When does the wipe happen?</summary><p>Wipes take place twice a month: Global wipe on the 7th with blueprint reset, and map wipe on the 24th with blueprints retained. Planned time: 22:00 Moscow time. Changes are announced on Discord.</p></details><details><summary>How can I contact the admins?</summary><p>Message us on the official Discord or email rusty.lub-slq@inbox.ru.</p></details></div><div className="contact-details"><a href="https://discord.gg/rustylub" target="_blank" rel="noreferrer">Discord</a><a href="mailto:rusty.lub-slq@inbox.ru">rusty.lub-slq@inbox.ru</a></div></section>;
}
export function PrivacyPageEn() {
 return <section className="content-section page-section">{title("Privacy policy","Information about data used by the Rusty.Lub website.")}<h3>1. General information</h3><p className="page-lead">The Rusty.Lub website provides information about the game server and community. When using website features, technical data and Steam profile details necessary for authentication and the account area may be processed.</p><h3>2. Steam authentication</h3><p className="page-lead">Sign-in uses Steam OpenID. The website does not request your Steam password. SteamID64 and publicly available profile data are used to identify the account.</p><h3>3. Storage and security</h3><p className="page-lead">Account data is processed to provide account features. Do not share sign-in links or authentication codes with third parties.</p><h3>4. Discord and profile data</h3><p className="page-lead">If a user chooses to link Discord, the service processes the Discord ID, username and public avatar URL. The OAuth token is used only to retrieve the verified profile and is not stored after linking.</p><h3>5. Orders and payments</h3><p className="page-lead">When purchasing a VIP Queue Pass, the service processes SteamID64, order ID, Platega transaction ID and status, amount, currency and transaction timestamps. The website does not receive or store card credentials; the payment provider processes them. The provider receives a pseudonymous buyer identifier derived from SteamID64 in the API-required email-format field; it is not the user’s personal email address.</p><h3>6. Cookies and technical data</h3><p className="page-lead">Short-lived, secure, essential cookies protect Steam and Discord OAuth flows against CSRF. Analytics and advertising cookies are not used. If they are introduced later, a consent mechanism will be added before they are set.</p><p className="page-lead">The player count and server map are loaded directly from BattleMetrics and RustMaps, so those services receive your IP address and browser technical data when the page opens.</p><h3>7. Player statistics</h3><p className="page-lead">For the public game-server leaderboard, the service processes SteamID64, in-game nickname, kills, deaths, playtime and total gathered resources. These statistics are displayed for the current wipe, previous wipes and all time. Collection begins after the server-side statistics plugin is installed.</p><h3>8. Contact and rights</h3><p className="page-lead">For data access or deletion requests, contact rusty.lub-slq@inbox.ru. Data may be retained only as needed to provide the service, protect it and meet mandatory legal requirements.</p><p className="page-lead">This is an unofficial independent project and is not affiliated with Facepunch Studios.</p></section>;
}
export function CookiesPageEn() {
 return <section className="content-section page-section">{title("Cookie policy","Which cookies are used by the Rusty.Lub website.")}<h3>1. What cookies are</h3><p className="page-lead">Cookies are small pieces of data stored by your browser at a website’s request. This website uses them for the technical operation of selected features, not for advertising profiling.</p><h3>2. Cookies in use</h3><div className="server-card page-panel"><p><strong>rustylub_steam_state</strong> — short-lived state validation for Steam OpenID sign-in. Lifetime: up to 5 minutes. Path: /auth/steam.</p><p><strong>rustylub_discord_state</strong> — short-lived state validation for Discord OAuth account linking. Lifetime: up to 5 minutes. Path: /auth/discord.</p><p>In production, these cookies use HttpOnly, Secure and SameSite=Lax attributes. The relevant cookie is cleared after the OAuth callback is processed.</p></div><h3>3. Analytics and advertising</h3><p className="page-lead">No analytics or advertising cookies were found in the reviewed website source code. We do not claim to use these technologies. If they are introduced, their purposes and retention periods will be documented before launch.</p><h3>4. Managing cookies</h3><p className="page-lead">Essential OAuth cookies are created only when you start the relevant sign-in or account-linking flow. Blocking them may prevent those features from working. You can delete cookies in your browser settings; essential cookies may be created again when you use sign-in.</p><h3>5. Contact</h3><p className="page-lead">For questions about cookies and data processing: rusty.lub-slq@inbox.ru. This page describes cookies and does not replace the Personal Data Processing Policy.</p><p className="page-lead">Last updated: 27 November 2026. This description is based on source-code review; all cookies across production domains and third-party scripts must be checked before release.</p><a className="text-link" href="/en/privacy">Privacy policy</a></section>;
}
export function TermsPageEn() {
 return <section className="content-section page-section">{title("Terms of use","Terms for using the Rusty.Lub website.")}<h3>1. Website purpose</h3><p className="page-lead">The website publishes information about Rusty.Lub EU Medium, wipe schedules and the community, and provides access to available account features.</p><h3>2. Account</h3><p className="page-lead">Website authentication is provided through Steam. Users are responsible for their Steam account security and compliance with Steam rules.</p><h3>3. Game server</h3><p className="page-lead">Server availability, wipe schedules and game settings may change. Current announcements are published on the official Discord.</p><h3>4. Purchases and VIP Queue Pass</h3><p className="page-lead">If the store is enabled, a user may purchase a one-time VIP Queue Pass valid for 7 days from server-side issuance. It grants only the native Rust queue-skip privilege and does not provide items, resources, boosted rates or a guaranteed free slot. The price in RUB is displayed in the account before checkout. The validity period starts after payment confirmation and actual server-side issuance. There are no recurring payments or automatic renewals.</p><h3>5. Payment, cancellation and refunds</h3><p className="page-lead">Payments are processed by Platega. An order is considered paid only after server-side provider confirmation. An unpaid order expires with the payment form and requires no separate cancellation. Refund requests for paid orders must be sent to rusty.lub-slq@inbox.ru with the order ID and SteamID64. Refunds are assessed with regard to the delivered portion of the service, documented costs and mandatory consumer rights under applicable law. If a paid pass was not issued because of a technical failure, the user may request a full refund.</p><h3>6. Limitations</h3><p className="page-lead">This is an unofficial project and is not affiliated with Facepunch Studios. Server availability depends on RustDedicated, Steam, hosting and network services. Continuous availability and an unchanged wipe schedule are not guaranteed.</p><h3>7. Contact</h3><p className="page-lead">For website and order support: rusty.lub-slq@inbox.ru.</p></section>;
}
export function AccountPageEn() {
 return <section className="account-band page-account"><div><h1>Player account</h1><p>Sign in through Steam. Your Rusty.Lub profile is created automatically on first sign-in. No other registration methods are available.</p></div><Suspense fallback={<div className="page-panel" role="status">LOADING ACCOUNT…</div>}><AccountPanel language="en" /></Suspense></section>;
}
export function LinkPageEn() {
 return <section className="content-section page-section">{title("Link your accounts","Sign in through Steam, then link Discord to your Rusty.Lub profile.")}<Suspense fallback={<div className="page-panel" role="status">LOADING…</div>}><AccountPanel language="en" /></Suspense></section>;
}
export function LeaderboardsPageEn() {
 return <section className="content-section page-section">{title("Player leaderboard","Live game-server statistics: current wipe, previous wipe archive and all-time player records.")}<PlayerLeaderboard lang="en" /></section>;
}
export function StorePageEn() {
 return <section className="content-section page-section">{title("Store","One-time VIP Queue Pass valid for 7 days.")}{panel(<><h2>VIP Queue Pass, 7 days</h2><p className="page-lead">The pass uses Rust’s native queue-skip permission. The server remains strictly Vanilla: no Carbon, Oxide or other plugins. It does not provide items, resources, boosted rates or guarantee an available slot. The validity period starts after payment confirmation and permission issuance.</p><Suspense fallback={<div className="page-panel" role="status">LOADING…</div>}><AccountPanel language="en" /></Suspense></>)}</section>;
}
export function NotFoundPageEn() {
 return <section className="content-section page-section">{title("Page not found","This address does not exist on the Rusty.Lub website.")}<a className="btn btn-red" href="/en">Back to home</a></section>;
}
