import { useCallback, useEffect, useState } from "react";

type ClanDirectoryItem = {
  id: string;
  name: string;
  tag: string;
  description: string;
  logoUrl: string | null;
  memberCount: number;
  myRequest: { id: string; status: string; created_at: string } | null;
};
type Request = (path: string, init?: RequestInit) => Promise<unknown>;
type Props = {
  language: "ru" | "en";
  request: Request;
  membership: { clan_id: string; role: string } | null;
  onRefresh: () => Promise<void>;
};

export default function ClanDirectory({ language, request, membership, onRefresh }: Props) {
  const en = language === "en";
  const t = (ru: string, english: string) => en ? english : ru;
  const [clans, setClans] = useState<ClanDirectoryItem[]>([]);
  const [currentMembership, setCurrentMembership] = useState(membership);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await request("/clans") as { clans?: ClanDirectoryItem[]; membership?: Props["membership"] };
      setClans(Array.isArray(data?.clans) ? data.clans : []);
      if (data && "membership" in data) setCurrentMembership(data.membership || null);
      setError("");
    } catch (e) {
      setError(directoryError(e, en));
    } finally {
      setLoading(false);
    }
  }, [request]);

  useEffect(() => { void load(); }, [load]);

  async function apply(clanId: string) {
    setBusyId(clanId);
    setError("");
    try {
      await request("/clans/" + clanId + "/requests", { method: "POST", body: JSON.stringify({ message: "" }) });
      await load();
    } catch (e) {
      setError(directoryError(e, en));
    } finally {
      setBusyId("");
    }
  }

  async function cancel(clanId: string, requestId: string) {
    setBusyId(clanId);
    setError("");
    try {
      await request("/clans/" + clanId + "/requests/" + requestId, { method: "DELETE" });
      await load();
    } catch (e) {
      setError(directoryError(e, en));
    } finally {
      setBusyId("");
    }
  }

  return <section className="clan-directory">
    <div className="clan-directory-heading">
      <div><h2>{t("Кланы сообщества", "Community clans")}</h2><p>{t("Выбери клан и отправь заявку на вступление.", "Choose a clan and send a membership request.")}</p></div>
      <span>{clans.length}</span>
    </div>
    {loading ? <p className="clan-muted">{t("Загружаем список кланов…", "Loading clans…")}</p>
      : !clans.length ? <div className="clan-panel clan-directory-empty"><h3>{t("Пока нет созданных кланов", "No clans yet")}</h3><p>{t("Создай первый клан сообщества.", "Create the first community clan.")}</p></div>
      : <div className="clan-directory-grid">
        {clans.map((clan) => {
          const isCurrent = currentMembership?.clan_id === clan.id;
          const pending = clan.myRequest?.status === "pending";
          return <article className="clan-directory-card" key={clan.id}>
            <div className="clan-directory-logo">
              {clan.logoUrl ? <img src={clan.logoUrl} alt="" /> : <span>{clan.tag}</span>}
            </div>
            <div className="clan-directory-info">
              <span className="clan-tag">[{clan.tag}]</span>
              <h3>{clan.name}</h3>
              <p>{clan.description || t("Описание пока не добавлено.", "No description yet.")}</p>
              <small>{t("Участников", "Members")}: {clan.memberCount}</small>
            </div>
            <div className="clan-directory-action">
              {isCurrent ? <span className="clan-directory-status">{t("Ваш клан", "Your clan")}</span>
                : pending ? <><span className="clan-directory-status">{t("Заявка отправлена", "Request sent")}</span>
                  <button className="btn" type="button" disabled={busyId === clan.id} onClick={() => void cancel(clan.id, clan.myRequest!.id)}>{t("Отменить", "Cancel")}</button></>
                : currentMembership ? <span className="clan-muted">{t("Сначала выйди из текущего клана.", "Leave your current clan first.")}</span>
                : <button className="btn btn-primary" type="button" disabled={!!busyId} onClick={() => void apply(clan.id)}>{t("Подать заявку", "Request to join")}</button>}
            </div>
          </article>;
        })}
      </div>}
    {error && <p className="clan-message clan-error" role="alert">{t("Не удалось выполнить действие: ", "Action failed: ")}{error}</p>}
    <button className="btn clan-directory-refresh" type="button" disabled={loading || !!busyId} onClick={() => { void load(); void onRefresh(); }}>{t("Обновить список", "Refresh list")}</button>
  </section>;
}

function directoryError(error: unknown, en: boolean) {
  const code = error instanceof Error ? error.message : "clans_request_failed";
  const messages: Record<string, [string, string]> = {
    clan_already_member: ["Ты уже состоишь в клане.", "You are already in a clan."],
    clan_request_pending: ["Заявка уже отправлена.", "A request has already been sent."],
    clan_request_not_found: ["Заявка уже обработана или не найдена.", "The request was already handled or could not be found."],
    clan_permission_denied: ["Недостаточно прав для этого действия.", "You do not have permission to do that."],
  };
  return messages[code]?.[en ? 1 : 0] || (en ? "Could not load the clan list. Please try again." : "Не удалось загрузить список кланов. Попробуй ещё раз.");
}
