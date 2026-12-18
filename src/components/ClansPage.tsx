import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import { auth, onAuthStateChanged, type User } from "../lib/auth";
import ClanDirectory from "./ClanDirectory";

type ClanMember = {
  userId: string; role: "owner" | "deputy" | "member"; joinedAt: string;
  displayName: string; avatarUrl: string | null; steamId64: string | null; publicId: string | null;
};
type ClanInvite = {
  id: string; created_at: string; expires_at: string | null; max_uses: number;
  uses: number; revoked_at: string | null; created_by: string;
};
type Clan = {
  id: string; name: string; tag: string; description: string; logo_path: string | null;
  logoUrl: string | null; owner_user_id: string; created_at: string; updated_at: string;
};
type ClanJoinRequest = {
  id: string; userId: string; message: string; createdAt: string;
  displayName: string; avatarUrl: string | null; steamId64: string | null; publicId: string | null;
};
type Overview = {
  membership: { clan_id: string; user_id: string; role: ClanMember["role"]; joined_at: string } | null;
  clan: Clan | null; members: ClanMember[]; invites: ClanInvite[]; joinRequests: ClanJoinRequest[];
};
type Props = { language?: "ru" | "en" };

const API_BASE = (import.meta.env.VITE_API_BASE_URL?.trim() || "https://rustylub-auth.onrender.com").replace(/\/$/, "");
const emptyOverview: Overview = { membership: null, clan: null, members: [], invites: [], joinRequests: [] };

export default function ClansPage({ language = "ru" }: Props) {
  const en = language === "en";
  const t = (ru: string, english: string) => en ? english : ru;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [overview, setOverview] = useState<Overview>(emptyOverview);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [name, setName] = useState("");
  const [tag, setTag] = useState("");
  const [description, setDescription] = useState("");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [inviteHours, setInviteHours] = useState("168");
  const [inviteUses, setInviteUses] = useState("10");
  const [createdInvite, setCreatedInvite] = useState("");
  const [inviteToken, setInviteToken] = useState("");
  const [inviteHandled, setInviteHandled] = useState(false);
  const [editing, setEditing] = useState(false);
  const [activeTab, setActiveTab] = useState<"list" | "manage" | "create">("list");

  const request = useCallback(async (path: string, init: RequestInit = {}) => {
    if (!user) throw new Error("unauthorized");
    const token = await user.getIdToken();
    const response = await fetch(API_BASE + path, {
      ...init,
      headers: { Authorization: "Bearer " + token, ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers || {}) },
      cache: "no-store",
    });
    if (response.status === 204) return null;
    const payload = await response.json().catch(() => ({})) as { error?: string; clan?: Clan; invite?: { url: string }; [key: string]: unknown };
    if (!response.ok) throw new Error(payload.error || "clans_request_failed");
    return payload;
  }, [user]);

  const load = useCallback(async () => {
    if (!user) { setOverview(emptyOverview); setLoading(false); return; }
    setLoading(true);
    try {
      const data = await request("/clans/me") as unknown as Overview;
      setOverview(data || emptyOverview);
      setError("");
    } catch (e) {
      setError(errorText(e, en));
    } finally { setLoading(false); }
  }, [user, request, en]);

  useEffect(() => onAuthStateChanged(auth, (current) => {
    setUser(current);
    setAuthReady(true);
  }), []);

  useEffect(() => { if (authReady) void load(); }, [authReady, load]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get("invite") || "";
    if (!token) return;
    setInviteToken(token);
    if (!user || inviteHandled) return;
    setInviteHandled(true);
    setBusy(true);
    void request("/clans/join/" + encodeURIComponent(token), { method: "POST" })
      .then(async () => {
        params.delete("invite");
        window.history.replaceState({}, document.title, window.location.pathname + (params.toString() ? "?" + params.toString() : "") + window.location.hash);
        setInviteToken("");
        setNotice(t("Ты вступил в клан.", "You joined the clan."));
        setActiveTab("manage");
        await load();
      })
      .catch((e) => setError(errorText(e, en)))
      .finally(() => setBusy(false));
  }, [user, inviteHandled, request, load, en]);

  useEffect(() => {
    if (overview.clan) {
      setName(overview.clan.name);
      setTag(overview.clan.tag);
      setDescription(overview.clan.description || "");
      setActiveTab("manage");
    } else if (activeTab === "manage") {
      setActiveTab("list");
    }
  }, [overview.clan?.id, overview.clan?.name, overview.clan?.tag, overview.clan?.description]);

  const role = overview.membership?.role;
  const canInvite = role === "owner" || role === "deputy";
  const deputyCount = useMemo(() => overview.members.filter((member) => member.role === "deputy").length, [overview.members]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      if (overview.clan && editing) {
        await request("/clans/" + overview.clan.id, { method: "PATCH", body: JSON.stringify({ name, tag, description }) });
        setNotice(t("Информация о клане обновлена.", "Clan details updated."));
        setEditing(false);
      } else {
        const created = await request("/clans", { method: "POST", body: JSON.stringify({ name, tag, description }) }) as { clan?: Clan };
        let logoError: unknown = null;
        if (logoFile && created?.clan?.id) {
          try { await uploadLogoForClan(created.clan.id, logoFile); }
          catch (e) { logoError = e; }
        }
        setLogoFile(null);
        setNotice(logoError
          ? t("Клан создан, но логотип загрузить не удалось.", "Clan created, but the logo could not be uploaded.")
          : t("Клан создан.", "Clan created."));
        setActiveTab("manage");
        await load();
        if (logoError) setError(errorText(logoError, en));
        return;
      }
      await load();
    } catch (e) { setError(errorText(e, en)); }
    finally { setBusy(false); }
  }

  async function makeInvite(event: FormEvent) {
    event.preventDefault();
    if (!overview.clan) return;
    setBusy(true); setError(""); setCreatedInvite("");
    try {
      const hours = inviteHours === "never" ? null : Number(inviteHours);
      const data = await request("/clans/" + overview.clan.id + "/invites", {
        method: "POST", body: JSON.stringify({ maxUses: Number(inviteUses), expiresInHours: hours }),
      }) as { invite: { url: string } };
      setCreatedInvite(data.invite.url);
      await load();
    } catch (e) { setError(errorText(e, en)); }
    finally { setBusy(false); }
  }

  async function memberAction(member: ClanMember, action: "deputy" | "member" | "remove" | "transfer") {
    if (!overview.clan) return;
    const confirmText = action === "remove" ? t("Исключить игрока из клана?", "Remove this player from the clan?")
      : action === "transfer" ? t("Передать этому игроку владение кланом? Это действие нельзя отменить автоматически.", "Transfer clan ownership to this player? This cannot be automatically undone.")
      : "";
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const base = "/clans/" + overview.clan.id + "/members/" + member.userId;
      if (action === "remove") await request(base, { method: "DELETE" });
      else if (action === "transfer") await request("/clans/" + overview.clan.id + "/transfer", { method: "POST", body: JSON.stringify({ newOwnerId: member.userId }) });
      else await request(base, { method: "PATCH", body: JSON.stringify({ role: action }) });
      setNotice(action === "transfer" ? t("Владелец клана изменён.", "Clan owner transferred.") : t("Состав клана обновлён.", "Clan roster updated."));
      await load();
    } catch (e) { setError(errorText(e, en)); }
    finally { setBusy(false); }
  }

  async function leaveClan() {
    if (!overview.clan) return;
    if (!window.confirm(t(
      "Покинуть клан? Для повторного вступления понадобится приглашение или одобрение заявки.",
      "Leave this clan? You will need an invitation or an approved request to rejoin."
    ))) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await request("/clans/" + overview.clan.id + "/leave", { method: "DELETE" });
      setNotice(t("Ты покинул клан.", "You left the clan."));
      setActiveTab("list");
      await load();
    } catch (e) { setError(errorText(e, en)); }
    finally { setBusy(false); }
  }

  async function reviewJoinRequest(joinRequest: ClanJoinRequest, action: "accept" | "reject") {
    if (!overview.clan) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await request("/clans/" + overview.clan.id + "/requests/" + joinRequest.id, {
        method: "PATCH", body: JSON.stringify({ action }),
      });
      setNotice(action === "accept" ? t("Игрок принят в клан.", "Player joined the clan.") : t("Заявка отклонена.", "Request rejected."));
      await load();
    } catch (e) { setError(errorText(e, en)); }
    finally { setBusy(false); }
  }

  async function revokeInvite(inviteId: string) {
    if (!overview.clan) return;
    setBusy(true); setError("");
    try { await request("/clans/" + overview.clan.id + "/invites/" + inviteId, { method: "DELETE" }); await load(); }
    catch (e) { setError(errorText(e, en)); }
    finally { setBusy(false); }
  }

  async function uploadLogoForClan(clanId: string, file: File) {
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 1024 * 1024) {
      throw new Error("clan_logo_invalid");
    }
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
      reader.onerror = () => reject(new Error("clan_logo_invalid"));
      reader.readAsDataURL(file);
    });
    await request("/clans/" + clanId + "/logo", { method: "POST", body: JSON.stringify({ mimeType: file.type, data }) });
  }

  async function uploadLogo(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !overview.clan) return;
    setBusy(true); setError("");
    try {
      await uploadLogoForClan(overview.clan.id, file);
      setNotice(t("Логотип обновлён.", "Clan logo updated."));
      await load();
    } catch (e) { setError(errorText(e, en)); }
    finally { setBusy(false); }
  }

  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setNotice(t("Ссылка скопирована.", "Link copied.")); }
    catch { setError(t("Не удалось скопировать ссылку.", "Could not copy the link.")); }
  }

  const inviteStatus = (invite: ClanInvite) => invite.revoked_at ? t("Отозвана", "Revoked")
    : invite.expires_at && Date.parse(invite.expires_at) <= Date.now() ? t("Истекла", "Expired")
    : invite.uses >= invite.max_uses ? t("Лимит использований исчерпан", "Use limit reached")
    : t("Активна", "Active");

  return <section className="container page-section clans-page">
    <div className="section-heading page-heading">
      <div><p className="eyebrow">RUSTY.LUB · COMMUNITY</p><h1>{t("Кланы", "Clans")}</h1>
        <p className="page-lead">{t("Создавай команду, приглашай игроков и управляй составом.", "Create a team, invite players and manage your roster.")}</p></div>
    </div>

    {!authReady || loading ? <div className="clan-panel"><p>{t("Загрузка…", "Loading…")}</p></div> : !user ? <div className="clan-panel">
      <h2>{t("Войди через Steam", "Sign in with Steam")}</h2>
      <p>{t("Для создания клана и вступления в него нужен аккаунт Rusty.Lub.", "Sign in to your Rusty.Lub account to create or join a clan.")}</p>
      <a className="btn btn-primary" href={en ? "/en/account" : "/account"}>{t("Войти через Steam", "Sign in with Steam")}</a>
    </div> : <>
      <nav className="clan-tabs" aria-label={t("Разделы кланов", "Clan sections")}>
        <button type="button" className={activeTab === "list" ? "is-active" : ""} onClick={() => setActiveTab("list")}>{t("Список кланов", "Clan list")}</button>
        {overview.clan
          ? <button type="button" className={activeTab === "manage" ? "is-active" : ""} onClick={() => setActiveTab("manage")}>
              {role === "owner" || role === "deputy" ? t("Управление кланом", "Manage clan") : t("Ваш клан", "Your clan")}
            </button>
          : <button type="button" className={activeTab === "create" ? "is-active" : ""} onClick={() => setActiveTab("create")}>{t("Создать клан", "Create a clan")}</button>}
      </nav>
      {activeTab === "list" && <ClanDirectory language={language} request={request} membership={overview.membership} onRefresh={load} />}
      {activeTab === "manage" && overview.clan && <>
      <div className="clan-hero clan-panel">
        <div className="clan-logo-wrap">
          {overview.clan.logoUrl ? <img src={overview.clan.logoUrl} alt={overview.clan.name} className="clan-logo" /> : <div className="clan-logo clan-logo-empty">{overview.clan.tag}</div>}
          {role === "owner" && <label className="btn clan-upload">{t("Изменить логотип", "Change logo")}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={uploadLogo} disabled={busy} /></label>}
        </div>
        <div className="clan-identity"><span className="clan-tag">[{overview.clan.tag}]</span><h2>{overview.clan.name}</h2>
          <p>{overview.clan.description || t("Описание пока не добавлено.", "No description yet.")}</p>
          <small>{t("Участников", "Members")}: {overview.members.length} · {t("Заместителей", "Deputies")}: {deputyCount}/3</small>
        </div>
        {role === "owner" && <button className="btn" type="button" onClick={() => setEditing(!editing)}>{editing ? t("Отмена", "Cancel") : t("Настройки клана", "Clan settings")}</button>}
      </div>

      {role === "owner"
        ? <p className="clan-muted">{t("Чтобы покинуть клан, сначала передай владение другому участнику.", "To leave the clan, transfer ownership to another member first.")}</p>
        : <div className="clan-panel">
            <p>{t("Больше не хочешь состоять в этом клане?", "No longer want to be part of this clan?")}</p>
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void leaveClan()}>{t("Покинуть клан", "Leave clan")}</button>
          </div>}

      {editing && <form className="clan-panel clan-form" onSubmit={submit}>
        <h2>{t("Настройки клана", "Clan settings")}</h2>
        <label>{t("Название", "Clan name")}<input value={name} onChange={(e) => setName(e.target.value)} minLength={3} maxLength={32} required /></label>
        <label>{t("Тег (2–6 символов)", "Tag (2–6 characters)")}<input value={tag} onChange={(e) => setTag(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} minLength={2} maxLength={6} required /></label>
        <label>{t("Описание", "Description")}<textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={3} /></label>
        <button className="btn btn-primary" disabled={busy}>{t("Сохранить", "Save changes")}</button>
      </form>}

      <div className="clan-columns">
        <section className="clan-panel">
          <div className="clan-section-title"><h2>{t("Состав клана", "Clan members")}</h2><span>{overview.members.length}</span></div>
          <div className="clan-members">
            {overview.members.map((member) => <article className="clan-member" key={member.userId}>
              {member.avatarUrl ? <img src={member.avatarUrl} alt="" /> : <div className="clan-member-avatar">{member.displayName.slice(0, 1).toUpperCase()}</div>}
              <div className="clan-member-info"><strong>{member.displayName}</strong><small>{roleLabel(member.role, en)}{member.steamId64 ? " · " + member.steamId64 : ""}</small></div>
              {member.role === "owner" && <span className="clan-role-pill">{t("Владелец", "Owner")}</span>}
              {role === "owner" && member.role !== "owner" && <div className="clan-member-actions">
                {member.role === "deputy"
                  ? <button type="button" className="btn" disabled={busy} onClick={() => void memberAction(member, "member")}>{t("Снять зам.", "Demote")}</button>
                  : <button type="button" className="btn" disabled={busy || deputyCount >= 3} onClick={() => void memberAction(member, "deputy")}>{t("Назначить зам.", "Make deputy")}</button>}
                <button type="button" className="btn" disabled={busy} onClick={() => void memberAction(member, "transfer")}>{t("Передать", "Transfer")}</button>
                <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void memberAction(member, "remove")}>{t("Исключить", "Remove")}</button>
              </div>}
              {role === "deputy" && member.role === "member" && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void memberAction(member, "remove")}>{t("Исключить", "Remove")}</button>}
            </article>)}
          </div>
        </section>

        {canInvite && <section className="clan-panel">
          <h2>{t("Приглашения", "Invitations")}</h2>
          <form className="clan-invite-form" onSubmit={makeInvite}>
            <label>{t("Срок действия", "Expires in")}<select value={inviteHours} onChange={(e) => setInviteHours(e.target.value)}>
              <option value="24">{t("24 часа", "24 hours")}</option><option value="72">{t("3 дня", "3 days")}</option>
              <option value="168">{t("7 дней", "7 days")}</option><option value="720">{t("30 дней", "30 days")}</option>
              <option value="never">{t("Без срока", "Never")}</option>
            </select></label>
            <label>{t("Количество использований", "Maximum uses")}<input type="number" min="1" max="500" value={inviteUses} onChange={(e) => setInviteUses(e.target.value)} required /></label>
            <button className="btn btn-primary" disabled={busy}>{t("Создать ссылку", "Create invite link")}</button>
          </form>
          {createdInvite && <div className="clan-created-invite"><input readOnly value={createdInvite} onFocus={(e) => e.currentTarget.select()} /><button className="btn" type="button" onClick={() => void copy(createdInvite)}>{t("Копировать", "Copy")}</button></div>}
          <div className="clan-invite-list">
            {overview.invites.map((invite) => <div className="clan-invite-row" key={invite.id}>
              <div><strong>{invite.uses}/{invite.max_uses}</strong><small>{invite.expires_at ? new Date(invite.expires_at).toLocaleString(en ? "en-GB" : "ru-RU") : t("Без срока действия", "No expiry")}</small></div>
              <span>{inviteStatus(invite)}</span>
              {!invite.revoked_at && invite.uses < invite.max_uses && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void revokeInvite(invite.id)}>{t("Отозвать", "Revoke")}</button>}
            </div>)}
            {!overview.invites.length && <p className="clan-muted">{t("Пригласительных ссылок пока нет.", "No invite links yet.")}</p>}
          </div>
        </section>}
      </div>
      {canInvite && <section className="clan-panel clan-requests-panel">
        <div className="clan-section-title"><h2>{t("Заявки на вступление", "Join requests")}</h2><span>{overview.joinRequests.length}</span></div>
        {!overview.joinRequests.length ? <p className="clan-muted">{t("Новых заявок нет.", "No pending requests.")}</p>
          : <div className="clan-requests-list">{overview.joinRequests.map((joinRequest) => <article className="clan-request-row" key={joinRequest.id}>
            {joinRequest.avatarUrl ? <img src={joinRequest.avatarUrl} alt="" /> : <div className="clan-member-avatar">{joinRequest.displayName.slice(0, 1).toUpperCase()}</div>}
            <div className="clan-member-info"><strong>{joinRequest.displayName}</strong><small>{joinRequest.steamId64 || joinRequest.publicId || ""} · {new Date(joinRequest.createdAt).toLocaleString(en ? "en-GB" : "ru-RU")}</small>{joinRequest.message && <p>{joinRequest.message}</p>}</div>
            <div className="clan-member-actions">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void reviewJoinRequest(joinRequest, "accept")}>{t("Принять", "Accept")}</button>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void reviewJoinRequest(joinRequest, "reject")}>{t("Отклонить", "Reject")}</button>
            </div>
          </article>)}</div>}
      </section>}
      </>}
      {!overview.clan && activeTab === "create" && (inviteToken ? <div className="clan-panel">
          <h2>{t("Приглашение в клан", "Clan invitation")}</h2>
          <p>{t("Приглашение не удалось принять автоматически. Попробуй ещё раз.", "The invitation could not be accepted automatically. Try again.")}</p>
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => { setError(""); setInviteHandled(false); }}>{t("Принять приглашение", "Accept invitation")}</button>
        </div> : <form className="clan-panel clan-form clan-create-form" onSubmit={submit}>
          <p className="eyebrow">{t("НОВОЕ СООБЩЕСТВО", "NEW COMMUNITY")}</p><h2>{t("Создать клан", "Create a clan")}</h2>
          <p>{t("У тебя ещё нет клана. Создай свой и пригласи команду.", "You are not in a clan yet. Create one and invite your team.")}</p>
          <label>{t("Название клана", "Clan name")}<input value={name} onChange={(e) => setName(e.target.value)} minLength={3} maxLength={32} placeholder={t("Например, Rusty Squad", "For example, Rusty Squad")} required /></label>
          <label>{t("Тег клана", "Clan tag")}<input value={tag} onChange={(e) => setTag(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} minLength={2} maxLength={6} placeholder="RUST" required /><small>{t("От 2 до 6 латинских букв или цифр.", "2–6 Latin letters or numbers.")}</small></label>
          <label>{t("Описание", "Description")}<textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={4} placeholder={t("Расскажи о своём клане…", "Tell players about your clan…")} /></label>
          <label className="clan-logo-field">{t("Логотип (необязательно)", "Logo (optional)")}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setLogoFile(e.target.files?.[0] || null)} disabled={busy} /><small>{logoFile?.name || t("PNG, JPG или WebP, до 1 МБ.", "PNG, JPG or WebP, up to 1 MB.")}</small></label>
          <button className="btn btn-primary" disabled={busy}>{t("Создать клан", "Create clan")}</button>
        </form>)}
    </>}
    {error && <p className="clan-message clan-error" role="alert">{t("Ошибка: ", "Error: ")}{errorTextLabel(error, en)}</p>}
    {notice && <p className="clan-message clan-success" role="status">{notice}</p>}
    {busy && <p className="clan-muted">{t("Выполняется операция…", "Working…")}</p>}
  </section>;
}

function roleLabel(role: ClanMember["role"], en: boolean) {
  return role === "owner" ? (en ? "Owner" : "Владелец") : role === "deputy" ? (en ? "Deputy" : "Заместитель") : (en ? "Member" : "Участник");
}
function errorText(error: unknown, en: boolean) {
  const code = error instanceof Error ? error.message : "clans_request_failed";
  const messages: Record<string, [string, string]> = {
    unauthorized: ["Войди через Steam.", "Sign in with Steam."],
    clan_already_member: ["Ты уже состоишь в клане.", "You are already in a clan."],
    clan_invite_invalid: ["Приглашение недействительно, истекло или исчерпало лимит.", "This invitation is invalid, expired or has reached its use limit."],
    clan_permission_denied: ["Недостаточно прав для этого действия.", "You do not have permission to do that."],
    clan_owner_required: ["Это действие доступно только владельцу.", "Only the clan owner can do that."],
    clan_owner_transfer_required: ["Перед выходом передай владение кланом другому участнику.", "Transfer clan ownership to another member before leaving."],
    clan_deputy_limit_reached: ["В клане уже назначены три заместителя.", "The clan already has three deputies."],
    clan_input_invalid: ["Проверь название, тег и описание клана.", "Check the clan name, tag and description."],
    clan_invite_options_invalid: ["Проверь срок действия и лимит использований ссылки.", "Check the invitation expiry and use limit."],
    clan_logo_invalid: ["Логотип должен быть PNG, JPG или WebP до 1 МБ.", "Logo must be PNG, JPG or WebP up to 1 MB."],
    clan_logo_upload_failed: ["Не удалось загрузить логотип.", "Could not upload the logo."],
    clan_service_unavailable: ["Система кланов временно недоступна.", "Clan service is temporarily unavailable."],
    clan_request_pending: ["Заявка уже отправлена.", "A request has already been sent."],
    clan_request_not_found: ["Заявка уже обработана или не найдена.", "The request was already handled or could not be found."],
    clan_request_message_invalid: ["Сообщение к заявке слишком длинное.", "The application message is too long."],
    clan_request_action_invalid: ["Недопустимое действие с заявкой.", "Invalid application action."],
    clan_user_unavailable: ["Аккаунт недоступен для вступления в клан.", "This account cannot join a clan."],
  };
  return messages[code]?.[en ? 1 : 0] || (en ? "The operation failed. Please try again." : "Не удалось выполнить действие. Попробуй ещё раз.");
}
function errorTextLabel(code: string, en: boolean) {
  return errorText(new Error(code), en);
}
