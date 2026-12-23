import { onRequest } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { handler } from "./http.js";
import { Ledger } from "./ledger.js";
import { playStore } from "./play.js";
import { apple } from "./apple.js";
import { validateCatalog, check } from "./model.js";

const settings = defineSecret("RD_SETTINGS");
const app = initializeApp();
let serve;
export const revenueDawg = onRequest(
  {
    region: "us-central1",
    secrets: [settings],
    maxInstances: 10,
    timeoutSeconds: 60,
    invoker: "public",
  },
  async (req, res) => {
    if (!serve) {
      try {
        const config = JSON.parse(settings.value());
        check(
          config.project === process.env.GCLOUD_PROJECT,
          "project_mismatch",
        );
        config.catalog = validateCatalog(config.catalog);
        serve = handler({
          config,
          store: new Ledger(getFirestore(app), config.environment),
          apple: apple(config),
          play: config.play ? playStore(config) : undefined,
          auth: getAuth(app),
        });
      } catch {
        res.status(503).json({ error: "configuration_error" });
        return;
      }
    }
    await serve(req, res);
  },
);
