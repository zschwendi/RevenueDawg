# Install and operate RevenueDawg 0.1

New deployment? Start with [Firebase from an empty project](FIREBASE.md) and [the payment flow](PAYMENTS.md).

## Local verification

Use macOS or Linux with a POSIX shell, Node 24 LTS (24.12+), npm, Firebase CLI 16.0.1, JDK 25 and OpenSSL 3. On macOS put the JDK's bin directory and Homebrew OpenSSL first on PATH. The SDK requires Swift 6 with Apple SDKs.

```sh
npm install --global firebase-tools@16.0.1
./rd doctor catalog.example.json
./rd prepare
./rd test
./rd smoke
./rd demo
```

Preparation installs pinned dependencies with lifecycle scripts disabled, fetches Apple's G3 root over HTTPS, checks its SHA-256 digest and runs the unit suite and production audit. The local commands use `demo-revenuedawg` and loopback ports 8180, 9199 and 5001. The Firebase CLI can download its emulator at first use. Integration tests and the demo start an ephemeral HTTP adapter. Smoke starts the actual Functions runtime with dummy configuration and refuses to overwrite an existing `functions/.secret.local`.

## Connect Sandbox first

1. Use a new Firebase project for one bundle and one environment. Select the billing plan required for Cloud Functions and set budget alerts. Create the default Firestore database in Native mode, choose an appropriate location near us-central1 and enable the required Auth providers. If using anonymous sign-in, plan for provider linking before the session is lost. Do not reuse a project that has client Firestore rules. The deployment replaces those rules across the entire default database.
2. Run `firebase login` and `firebase projects:list`. Verify the project ID, account, role, function region and data location. The deployer needs rights to deploy Functions and rules, enable required APIs, and create, version and bind a secret. Review [Firebase deployment requirements](https://firebase.google.com/docs/functions/get-started) and [secret management](https://firebase.google.com/docs/functions/config-env). Limit runtime IAM to the necessary Auth reads, Firestore data and secret access. Review default service-account privileges before serving users.
3. In App Store Connect, configure your products, subscriptions, prices, availability and sandbox testers. Obtain the bundle ID, numeric Apple ID, issuer UUID and an **In-App Purchase** key ID and its .p8 file. Keep the file outside the checkout with restricted permissions. Never put the key in a client app or chat. See [Apple's server library](https://github.com/apple/app-store-server-library-node) and [Apple PKI](https://www.apple.com/certificateauthority/).
4. Copy `catalog.example.json` to `catalog.local.json`. Each product maps to one entitlement. A consumable grants positive integral units. Never reuse an entitlement as both a credit and an unlock. Offerings group IDs in display order. Keep old IDs and grant definitions stable for refunds and restores. To retire a product remove it from offerings only.
5. Run the following from the checkout. Enter **Sandbox** with the exact capitalization. Use a trusted terminal without session recording.

```sh
./rd doctor catalog.local.json
./rd setup
```

The wizard validates inputs and the key format, asks for the exact project ID twice, prepares dependencies, checks the database, pipes one JSON secret named `RD_SETTINGS` to Secret Manager, and deploys only Firestore rules and `revenueDawg`. It prints the notification URL after a health probe. Cloud deployment can incur fees. The secret includes project, environment, bundle, appId, issuer, keyId, key and catalog. Do not export secret contents in a diagnostic.

6. Configure the **Sandbox** [App Store Server Notifications V2 URL](https://developer.apple.com/documentation/appstoreservernotifications/enabling-app-store-server-notifications) as `https://us-central1-PROJECT.cloudfunctions.net/revenueDawg/v1/apple`. Set `RD_URL` to the base ending in `/revenueDawg`. Run `./rd health` and request an Apple TEST notification. Confirm receipt using an audited events query. Health alone does not validate Apple credentials, secret rotation or network reachability to Apple.
7. Add the [SDK](SDK.md). Exercise the [live checklist](VERIFY.md) before real purchases. Repeat for Production using another project, matching Production identity and notification URL. Plan for App Review and TestFlight sandbox transactions explicitly. There is no automatic sandbox fallback.

## CLI and operator access

Supply a short-lived Firebase **ID token** from a trusted sign-in flow on stdin. An environment variable named RD_TOKEN also works. Do not paste bearer tokens into commands, issue reports or shared shells. Use a verified HTTPS origin you control. Only IPv4 loopback permits HTTP.

```sh
export RD_URL=https://us-central1-PROJECT.cloudfunctions.net/revenueDawg
./rd health
# Replace token_source with your local credential helper.
token_source | ./rd register
token_source | ./rd me
token_source | ./rd transactions
token_source | ./rd customer CUSTOMER_HASH
token_source | ./rd events CUSTOMER_HASH
token_source | ./rd transactions - CURSOR
token_source | ./rd reconcile TRANSACTION_ID
token_source | ./rd audit
```

Use a separate named operator account with MFA. From a trusted **server** administrator context in the correct project, grant one [Firebase custom claim](https://firebase.google.com/docs/auth/admin/custom-claims). Preserve unrelated claims and serialize changes. Example with an initialized Admin SDK and a verified target UID.

```js
const user = await auth.getUser(operatorUid)
const { rdReader, rdAdmin, ...other } = user.customClaims ?? {}
await auth.setCustomUserClaims(user.uid, { ...other, rdReader: true })
```

Use rdAdmin only for operators who need reconciliation, audit access or [paywall publishing](REMOTE-PAYWALL.md). To revoke, write just `other` and revoke refresh tokens. Record role changes in your IAM change log. The API checks both token claims and current user claims. A fresh interactive sign-in within 15 minutes is required. A token refresh does not reset the sign-in timestamp.

## Upgrade and recovery

Review changes to rules, catalog expectations, secret structure and [schema](SCHEMA.md). Back up the database, capture the current Git SHA and secret version reference, then test in Sandbox. Check out the reviewed revision, run `./rd prepare`, `./rd test`, `./rd smoke` and `./rd upgrade`. Upgrade reuses the existing secret. Run setup again to change catalog or credentials. Confirm events and restored purchases, then repeat against Production only after review. To roll back, redeploy the previous compatible revision and restore its secret configuration if changed. Do not overwrite the live ledger with a stale backup.

| Symptom | Recovery |
|---|---|
| CLI fails before tests | Check Node 24, Firebase CLI 16, Java 25, OpenSSL 3, available loopback ports and network access. |
| 401 or 403 | Verify project, UID, token age, disabled status and current claim. Reauthenticate. Never grant yourself a role from the client. |
| 409 or unbound event | Stop automatic retries that cannot fix identity. Review the original account and [migration rules](MIGRATION.md). |
| 503 or no notifications | Check function initialization, region, secret version, Apple API permissions, certificate availability and V2 URL. Retry with backoff and jitter, preserving the transaction ID or spend key. |
| Missing renewal | Query events and reconcile the last known transaction. Compare against Apple. No periodic backfill runs automatically. |
| Partial deployment | Recheck target, rule revision and deployed secret binding. Rerun the same configuration after fixing the error. Keep the previous client path available. |

Monitor unexpected 4xx/5xx rates, latency, signature failures, unfinished transactions, unbound and unhandled events, IAM changes, costs and missed notifications. Plan abuse controls and quotas before opening sign-up. Restrict direct service-account access because it bypasses Firestore rules.
