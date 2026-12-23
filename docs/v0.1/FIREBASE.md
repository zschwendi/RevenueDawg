# Firebase setup from an empty project

**Nothing in this repository points at a shared production backend.** The Swift client needs an endpoint and a way to get your Firebase ID token. The CLI needs your explicit target project to deploy. The example catalog contains fictional product IDs. Use App Store Connect for money reports.

To explore without a cloud project, follow [the local guide](SETUP.md#local-verification). The emulators and synthetic issuer have no role in a cloud deployment. There is no Firebase Hosting, website or iCloud requirement.

## 1. Choose the boundary before creating anything

Use one dedicated Firebase project per app and Store environment. Start with **Sandbox**. Create a separate Production project later. The supplied [rules](../../firestore.rules) cover the entire **default database**. Deploying them to an existing app project can break unrelated client access.

Already using Firebase Auth in another project? Your existing ID tokens are scoped to that project. Do not paste an existing endpoint into this template or silently replace the default Firebase app. Either sign in to the dedicated deployment project or design a reviewed identity bridge in your own backend. A bridge must authenticate the source identity, preserve a stable non-recycled UID and issue a session for the destination project. This preview does not install that bridge. Map account deletion, revocation and sign-out before migration.

## 2. Create the Firebase resources you own

| Console area | Action | Check before continuing |
|---|---|---|
| [Firebase console](https://console.firebase.google.com/) | Create a new project, confirm the generated project ID and select the billing plan required for Functions. Analytics is optional. | Record the **project ID**, not the display name or numeric project number. Set a billing alert. |
| Firestore → Create database | Choose Standard edition, Native mode, `(default)`, production rules and an appropriate location. The function is configured for us-central1. | No existing client collections depend on this database. A test-mode database is unnecessary. |
| Authentication → Sign-in method | Enable only the providers you intend to use. For a guest trial enable Anonymous. Set up a permanent provider for recovery and named operator access. | A test user can sign in to this project. Link guests to a recoverable identity before they lose the session. |
| Project settings → Your apps | Register the correct Apple bundle ID if using Firebase's Apple SDK. Download the matching GoogleService-Info.plist into your app target. Keep each environment's configuration separate. | The selected build uses the intended Firebase project and function URL. No Apple private key, service account or admin token belongs in the client. |

For Apple apps using Firebase Auth, add FirebaseAuth from [Firebase's Apple SDK](https://firebase.google.com/docs/ios/setup) where supported, initialize Firebase once at launch, then obtain the current user. For [anonymous sign-in and linking](https://firebase.google.com/docs/auth/ios/anonymous-auth), preserve the same UID. Pass a fresh ID token through the [RevenueDawg closure](SDK.md). The package itself uses StoreKit and HTTPS. It doesn't require a Firestore client.

## 3. Configure the store and deploy

Create the in-app purchases in App Store Connect. Note your numeric Apple app ID, bundle ID, In-App Purchase issuer UUID and key ID. Store the downloaded .p8 outside the checkout. Prepare your catalog with the literal product IDs from App Store Connect.

```sh
firebase login
firebase projects:list
cp catalog.example.json catalog.local.json
# Edit the local file before continuing.
./rd doctor catalog.local.json
./rd prepare
./rd test
./rd smoke
./rd setup
```

Run setup only after checking the active account and target. Choose Sandbox. Type the project ID again to confirm rule replacement and the billed deployment. The wizard validates the catalog and key format, checks the database, sends settings to Secret Manager via stdin, and deploys one function plus rules. It never creates a billing account, creates Apple products, or configures Apple's callback for you. Keep the terminal and any local debug logs private.

The [setup reference](SETUP.md) covers prerequisites, rotation, upgrade and rollback. The [Firestore quickstart](https://firebase.google.com/docs/firestore/quickstart) explains database mode and location. For Functions, see [deployment](https://firebase.google.com/docs/functions/get-started) and [Secret Manager bindings](https://firebase.google.com/docs/functions/config-env).

## 4. Verify who can do what

**Cloud Run access.** The function accepts internet traffic because mobile devices and Apple need to reach it. [Public invocation](https://docs.cloud.google.com/run/docs/authenticating/public) only gets a request to the handler. The handler checks the caller before returning private data or changing the ledger. Do not make the database public.

| Caller | What the handler accepts |
|---|---|
| No identity | GET /v1/health. No customer information. |
| App Store | POST /v1/apple with a verified Apple V2 signature, matching app and environment. No Firebase session. |
| App customer | Firebase ID token checked for revocation. The verified UID determines whose data can be read and whose wallet can be debited. Purchases also need signed Apple evidence and matching ownership. |
| Support operator | Recent nonanonymous sign-in and a current reader claim. Queries are audited. |
| Administrator | Recent sign-in, current admin claim and audit trail. Reconciliation fetches Apple state. No arbitrary credit operation. |

**Firestore access.** In Firebase → Firestore → Rules, compare the published policy to the file in this revision. Verify that the default database has no additive allow rule. Owner-only writes are still client writes. Do not let a customer edit a credit balance, a premium flag, an original transaction mapping or the record proving a grant has already been used. The [Admin SDK bypasses client rules](https://firebase.google.com/docs/firestore/security/rules-conditions). Its service identity needs separate review.

**Runtime IAM.** In Google Cloud → Cloud Run → revenueDawg, identify the service account on the active revision. In IAM, inspect that identity's direct and inherited grants. Separate it from the human deployer. Review [Firestore data permissions](https://docs.cloud.google.com/firestore/native/docs/security/iam) and [Firebase Auth user reads](https://docs.cloud.google.com/iam/docs/roles-permissions/firebaseauth). The function needs Firestore transactions, Auth lookup for revocation and live roles, and access to its one settings secret. Review broad Editor or Owner grants before production. Restrict Secret Manager access to the intended secret. The wizard does not provision a custom least-privilege identity or audit inherited IAM for you.

**Application attestation.** Firebase Auth identifies the user. App Check can add evidence about the calling app. This preview uses ordinary HTTPS routes and does not enforce App Check. Enabling it for Firestore alone would not protect a custom function. Follow [custom backend verification](https://firebase.google.com/docs/app-check/custom-resource-backend) to add token acquisition and server verification in your own deployment. Test eligible clients before enforcement. Keep Apple callbacks on their signature path and design a separate operator flow. Monitor abuse, costs, latency and failed authorizations.

## 5. Check the deployed result

Set RD_URL to the exact base URL returned for your deployment. Use your trusted HTTPS host only.

```sh
export RD_URL=https://us-central1-PROJECT.cloudfunctions.net/revenueDawg
./rd health
curl -sS -o /dev/null -w '%{http_code}\n' -H 'Content-Type: application/json' \
  --data '{}' "$RD_URL/v1/entitlements"
```

Expect the intended environment and an unauthenticated **401** on the customer route. A 200 on health checks only that the function initialized. Authenticate a sandbox customer and verify that registration returns a stable token, a guest cannot query the operator API, and directly writing to Firestore fails. Run the emulator tests to exercise these boundaries without touching real data.

In App Store Connect, set the sandbox V2 notification URL to the same origin and path plus `/v1/apple`. Send a TEST notification, then inspect it using the audited [events command](SETUP.md#cli-and-operator-access). Finally exercise the [real-device checklist](VERIFY.md). Never assume a green health response proves payment verification.

[How a purchase becomes access](PAYMENTS.md) · [HTTP contract](API.md) · [Database layout](SCHEMA.md)
