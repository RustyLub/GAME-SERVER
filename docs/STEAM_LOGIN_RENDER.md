# Вход через Steam: запуск backend Rusty.Lub на Render без Google Cloud Billing

В проекте уже реализованы Steam OpenID 2.0, проверка ответа Steam, создание Firebase-пользователя и Firebase Custom Token. Frontend уже обменивает одноразовый код на токен и вызывает `signInWithCustomToken`. Не переписывай эти части.

Этот способ размещает существующий backend из `backend/` на Render. Firebase Authentication и Firestore остаются в существующем проекте `rustylub`. Cloud Run и Google Cloud Billing для размещения backend не используются.

## Важные ограничения

- Для доступа к Firebase всё равно нужны IAM-права и JSON-ключ сервисного аккаунта. Это не требует включать Cloud Billing.
- В `render.yaml` выбран Render Free для первого запуска и проверки. Free-сервис засыпает после 15 минут без входящих запросов; пробуждение занимает около минуты. Render не рекомендует Free для production.
- JSON-ключ нельзя коммитить в GitHub, отправлять в чат или добавлять во frontend-переменные `VITE_*`.
- Этот способ запускает backend API, но не мигрирует Firebase и не настраивает Cloud Scheduler. VIP reconciliation/автоматическое снятие истёкшего Queue Pass отдельно не включено.

## 1. Подготовить Firebase credentials

В Google Cloud Console выбери проект `rustylub` → IAM & Admin → Service Accounts.

Создай отдельный сервисный аккаунт, например:

`rustylub-backend@rustylub.iam.gserviceaccount.com`

Выдай ему роли на проекте:

- **Firebase Authentication Admin** (`roles/firebaseauth.admin`) — управление пользователями Firebase Authentication и выпуск Custom Tokens.
- **Cloud Datastore User** (`roles/datastore.user`) — доступ к документам Firestore.

Backend будет использовать закрытый ключ из JSON-файла локально для подписи Custom Token. Для такого способа не нужна роль Service Account Token Creator для IAM signing. Не выдавай Owner или Editor.

Создай JSON key и сохрани его локально. Если политика организации запрещает создание ключей, остановись и не отключай защитные политики наугад. Не вставляй ключ в GitHub.

## 2. Создать Render Blueprint

1. Открой https://render.com/ и войди через GitHub.
2. Разреши Render доступ к репозиторию `RustyLub/GAME-SERVER`.
3. Выбери **New → Blueprint**.
4. Выбери репозиторий `RustyLub/GAME-SERVER`, ветку `main`.
5. Render обнаружит корневой `render.yaml`. Проверь настройки сервиса: `rustylub-auth`, Frankfurt, Root Directory `backend`, Health Check `/health`, Free plan.
6. Создай Blueprint. Первый deploy может завершиться ошибкой до добавления Firebase credentials — это ожидаемо.

## 3. Добавить JSON-ключ в Render

Открой сервис `rustylub-auth` → **Environment** → **Secret Files** → **Add file**.

- File name: `firebase-service-account.json`
- Contents: полное содержимое JSON-ключа сервисного аккаунта.

Render предоставляет файл по пути `/etc/secrets/firebase-service-account.json`. Не добавляй этот файл в репозиторий.

В Environment Variables проверь, что Blueprint установил:

`GOOGLE_APPLICATION_CREDENTIALS=/etc/secrets/firebase-service-account.json`

Сохрани изменения через **Save, rebuild, and deploy**.

## 4. Проверить backend

После успешного deploy открой URL сервиса, показанный Render:

`https://<фактическое-имя-сервиса>.onrender.com/health`

Ожидаемый ответ:

`{"ok":true}`

Используй именно выданный Render URL, а не пример из этой инструкции.

## 5. Подключить сайт к backend

Открой GitHub:

`RustyLub/GAME-SERVER → Settings → Secrets and variables → Actions → Variables`

Создай или обнови Repository Variable:

- Name: `VITE_API_BASE_URL`
- Value: фактический HTTPS URL Render без завершающего слеша.

Это публичный адрес API, не секрет. JSON-ключ сюда не добавлять.

Сохрани переменную и запусти **Actions → Deploy to GitHub Pages → Run workflow**. Workflow уже передаёт `VITE_API_BASE_URL` в Vite build.

## 6. Проверить Steam-вход

1. В Firebase Authentication → Settings → Authorized domains проверь, что есть `rusty-lub.online` и `rusty-lub.ru`.
2. Открой сайт → страницу аккаунта → «Войти через Steam».
3. Steam должен вернуть браузер на backend callback.
4. Backend проверит OpenID-ответ и перенаправит пользователя на сайт с одноразовым кодом.
5. Frontend обменяет код на Firebase Custom Token и выполнит `signInWithCustomToken`.
6. В Firebase Authentication → Users должен появиться пользователь с UID вида `steam_<SteamID64>`.

Если вход не прошёл, сначала проверь Render Logs. Никогда не публикуй JSON-ключ, Steam API key, Discord secret или RCON password.

## 7. Что ещё не включено автоматически

- Discord linking требует заполнить `DISCORD_CLIENT_ID` и `DISCORD_CLIENT_SECRET` в Render и зарегистрировать redirect URL `<RENDER_URL>/auth/discord/callback` в Discord Developer Portal.
- Без `STEAM_API_KEY` вход через Steam всё равно работает, но backend использует запасное имя `Steam Player` вместо получения имени и аватара через Steam Web API.
- VIP scheduler/reconciliation не считать работающим: текущий worker рассчитан на отдельный защищённый вызов и здесь не настроен.
- Free Render service засыпает после 15 минут без запросов; для постоянного production-входа потребуется сервис без spin-down.

## Официальные материалы

- Render Web Services: https://render.com/docs/web-services
- Render Free limitations: https://render.com/docs/free
- Render environment variables and secret files: https://render.com/docs/configure-environment-variables
