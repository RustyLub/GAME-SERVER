type Props = {
  consent: boolean | null;
  onConsentChange: (enabled: boolean) => void;
  settingsOpen: boolean;
  onSettingsOpen: () => void;
  onSettingsClose: () => void;
  language: "ru" | "en";
};

export function CookieConsent({ consent, onConsentChange, settingsOpen, onSettingsOpen, onSettingsClose, language }: Props) {
  const en = language === "en";
  if (consent === null && !settingsOpen) {
    return <aside className="cookie-consent" aria-label={en ? "Cookie preferences" : "Настройки cookies"}>
      <div className="cookie-consent-copy">
        <strong>{en ? "Your privacy matters" : "Ваш выбор важен"}</strong>
        <p>{en
          ? "We use essential storage for sign-in and security. Optional visit statistics are sent only with your permission."
          : "Для входа и безопасности используются необходимые механизмы хранения. Необязательная статистика посещений отправляется только с вашего согласия."}
          {" "}<a href={en ? "/en/cookies" : "/cookies"}>{en ? "Learn more" : "Подробнее"}</a>
        </p>
      </div>
      <div className="cookie-consent-actions">
        <button type="button" className="cookie-button cookie-button-primary" onClick={() => onConsentChange(true)}>{en ? "Accept" : "Принять"}</button>
        <button type="button" className="cookie-button" onClick={() => onConsentChange(false)}>{en ? "Reject" : "Отклонить"}</button>
        <button type="button" className="cookie-button cookie-button-quiet" onClick={onSettingsOpen}>{en ? "Settings" : "Настроить"}</button>
      </div>
    </aside>;
  }

  if (!settingsOpen) return null;
  return <div className="cookie-settings-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onSettingsClose(); }}>
    <section className="cookie-settings" role="dialog" aria-modal="true" aria-labelledby="cookie-settings-title">
      <button type="button" className="cookie-settings-close" onClick={onSettingsClose} aria-label={en ? "Close" : "Закрыть"}>×</button>
      <h2 id="cookie-settings-title">{en ? "Cookie settings" : "Настройки cookies"}</h2>
      <p>{en ? "Essential storage is always active because it is required for sign-in and security." : "Необходимые механизмы хранения всегда активны, поскольку нужны для входа и безопасности."}</p>
      <div className="cookie-setting-row">
        <div><strong>{en ? "Optional visit statistics" : "Необязательная статистика посещений"}</strong><p>{en ? "Allows the site to send page visits and referrer information to its own server." : "Разрешает отправлять на собственный сервер сведения о посещённых страницах и источнике перехода."}</p></div>
        <span className="cookie-setting-status">{en ? "Optional" : "По желанию"}</span>
      </div>
      <div className="cookie-consent-actions">
        <button type="button" className="cookie-button cookie-button-primary" onClick={() => { onConsentChange(true); onSettingsClose(); }}>{en ? "Allow statistics" : "Разрешить статистику"}</button>
        <button type="button" className="cookie-button" onClick={() => { onConsentChange(false); onSettingsClose(); }}>{en ? "Reject statistics" : "Отклонить статистику"}</button>
      </div>
    </section>
  </div>;
}
