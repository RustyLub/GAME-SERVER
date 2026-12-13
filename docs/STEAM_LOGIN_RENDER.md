# Вход через Steam: запуск на Render (бесплатно, без карты)

Сервер из папки `backend` запускается на Render, вход и профили остаются в проекте Firebase `rustylub` (бесплатный тариф Spark).

## 1. Firebase

1. https://console.firebase.google.com → проект `rustylub`.
2. Authentication → Get started (если ещё не включён).
3. Firestore Database: если базы нет, Create database → Production mode. Если есть, не трогать.
4. Firestore → Rules: сохранить копию текущих правил, вставить содержимое `firestore.rules`, Publish.
5. Project settings → Service accounts → Generate new private key. Файл с ключом никому не отправлять и не добавлять в Git.

## 2. Render

1. https://render.com → вход через GitHub → New → Web Service → репозиторий `RustyLub/GAME-SERVER`.
2. Root Directory: `backend`. Build Command: `npm install`. Start Command: `npm start`. Instance Type: Free. Region: Frankfurt.
3. Environment Variables:
   - `NODE_ENV` = `production`
   - `FIREBASE_PROJECT_ID` = `rustylub`
   - `FRONTEND_ORIGIN` = `https://rusty-lub.online`
   - `GOOGLE_APPLICATION_CREDENTIALS` = `/etc/secrets/firebase-key.json`
4. Secret Files → Filename `firebase-key.json`, в содержимое вставить файл ключа целиком.
5. Deploy. Проверка: `https://АДРЕС.onrender.com/health` отвечает `{"ok":true}`.

## 3. Сайт

В GitHub → Settings → Secrets and variables → Actions → Variables задать `VITE_API_BASE_URL` = адрес Render (без `/` в конце) и перезапустить публикацию.

## Ограничение бесплатного тарифа

Сервер засыпает после 15 минут без запросов; первый вход после этого занимает около минуты.
