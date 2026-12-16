import { useEffect } from "react";
import AdminPage from "../pages/AdminPage";
import { apiBase } from "../lib/api";
import "./theme.css";
import "./admin-v2.css";

/**
 * Separate light-only administration shell.
 * Existing CMS/API and Steam session verification remain the source of truth.
 */
export default function AdminV2Page() {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = "Администрирование — Rusty.Lub";
    return () => { document.title = previousTitle; };
  }, []);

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
        <aside className="rl-admin-sidebar" aria-label="Навигация панели">
          <div className="rl-admin-sidebar-caption">УПРАВЛЕНИЕ</div>
          <div className="rl-admin-sidebar-item is-active"><span className="rl-admin-sidebar-icon">▦</span> Панель управления</div>
          <div className="rl-admin-sidebar-caption">РАЗДЕЛЫ CMS</div>
          <p className="rl-admin-sidebar-help">Навигация по разделам находится в рабочей области. Доступные действия определяются ролью Steam-аккаунта.</p>
          <div className="rl-admin-sidebar-footer">
            <span className="rl-admin-avatar">RL</span>
            <span><strong>Rusty.Lub</strong><small>Steam access</small></span>
          </div>
        </aside>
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
