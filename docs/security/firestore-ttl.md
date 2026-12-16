# Firestore TTL policies

The backend uses the named Firestore database
`ai-studio-rustylub-2e66bd8d-85dd-4eba-bb83-f354ddc97d59`
in Firebase project `rustylub`.

The rate-limit collections write an `expiresAt` timestamp. Enable Firestore TTL
for both collection groups so expired limiter documents are eventually removed.

Run these commands from an authenticated Google Cloud CLI session with
Firestore/Datastore administration permissions:

```bash
gcloud config set project rustylub

gcloud firestore fields ttls update expiresAt \
  --collection-group=steamAuthRateLimits \
  --database=ai-studio-rustylub-2e66bd8d-85dd-4eba-bb83-f354ddc97d59 \
  --enable-ttl

gcloud firestore fields ttls update expiresAt \
  --collection-group=promoCheckRateLimits \
  --database=ai-studio-rustylub-2e66bd8d-85dd-4eba-bb83-f354ddc97d59 \
  --enable-ttl
```

Verify both policies:

```bash
gcloud firestore fields ttls list \
  --database=ai-studio-rustylub-2e66bd8d-85dd-4eba-bb83-f354ddc97d59
```

TTL deletion is asynchronous; it is not an exact-time scheduler. Rate limiting
must continue to work correctly when expired documents remain temporarily.
