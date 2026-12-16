import { useEffect, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth } from "../lib/firebase";
import { apiBase, authedFetch, ApiError } from "../lib/api";
import AdminPage from "../pages/AdminPage";
import "./theme.css";
import "./admin-v2.css";

type AdminIdentity = { role: "owner" | "admin"; steamId64: string; publicId: string | null };

export default function AdminV2Page() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [authorized, setAuthorized] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    document.title = "Страница не найдена — Rusty.Lub";
    if (!auth) { setUser(null); setChecking(false); return; }
    return onAuthStateChanged(auth, (current) => setUser(current));
  }, []);

  useEffect(() => {
    let active = true;
    setChecking(true);
    setAuthorized(false);
    if (!user) {
      if (user === null && active) setChecking(false);
      return () => { active = false; };
    }
    authedFetch<AdminIdentity>("/cms/me")
      .then(() => {
        if (!active) return;
        setAuthorized(true);
        document.title = "Администрирование — Rusty.Lub";
      })
      .catch((error) => {
        if (!active) return;
        // Treat missing, expired and non-admin sessions identically: do not reveal the panel.
        if (!(error instanceof ApiError) || error.status !== 401 && error.status !== 403) {
          setAuthorized(false);
        }
      })
      .finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, [user]);

  if (checking || user === undefined) {
    return <main className="admin-page"><p className="admin-note">Проверка доступа…</p></main>;
  }
  if (!user || !authorized) {
    return <main className="admin-page" aria-live="polite"><h1>Страница не найдена</h1><p>Запрошенная страница недоступна.</p></main>;
  }

  return (
    <div className="rl-admin-v2">
      <header className="rl-admin-topbar">
        <a className="rl-admin-brand" href="/" aria-label="Rusty.Lub — на сайт">
          <span className="rl-admin-brand-mark">R</span>
          <span><strong>Rusty.Lub</strong><small>ADMINISTRATION</small></span>
        </a>
        <div className="rl-admin-topbar-right">
          <span className="rl-admin-env"><i /> Рабочая панель</span>
          <a href="/" className="rl-admin-site-link">Открыть сайт</a>
        </div>
      </header>
      <div className="rl-admin-workspace" id="admin-workspace">
        <main className="rl-admin-main">
          <div className="rl-admin-page-heading">
            <div><div className="rl-admin-eyebrow">RUSTY.LUB / CONTROL CENTER</div><h1>Панель управления</h1><p>Управление сайтом, участниками и сервисами Rusty.Lub.</p></div>
            <span className="rl-admin-secure"><span /> Защищённый доступ</span>
          </div>
          <div className="rl-admin-content">
            <AdminPage language="ru" api={apiBase} />
          </div>
          <footer className="rl-admin-footer">Rusty.Lub Administration · Доступ защищён проверкой Steam-сессии на сервере.</footer>
        </main>
      </div>
    </div>
  );
}
