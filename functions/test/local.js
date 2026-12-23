import { initializeApp, deleteApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { Ledger } from "../src/ledger.js";
import { handler } from "../src/http.js";
import { config, fixture } from "./fixture.js";
import assert from "node:assert/strict";

export async function local(play) {
  const projectId = "demo-revenuedawg";
  const host = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  assert.equal(process.env.GCLOUD_PROJECT, projectId);
  assert.equal(host, "127.0.0.1:9199");
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8180");
  const app = initializeApp({ projectId });
  const auth = getAuth(app),
    store = new Ledger(getFirestore(app), config.environment);
  const f = fixture();
  const serve = handler({ config, store, apple: f.apple, auth, play });
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    req.rawBody = Buffer.concat(chunks);
    req.body = JSON.parse(req.rawBody.toString() || "{}");
    res.set = res.setHeader;
    res.status = (code) => {
      res.statusCode = code;
      return res;
    };
    res.json = (data) => res.end(JSON.stringify(data));
    await serve(req, res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  async function user(admin = false) {
    let body = { returnSecureToken: true },
      action = "signUp";
    if (admin) {
      const email = randomUUID() + "@example.invalid",
        password = randomUUID();
      const u = await auth.createUser({ email, password });
      await auth.setCustomUserClaims(
        u.uid,
        admin === "reader" ? { rdReader: true } : { rdAdmin: true },
      );
      body = { ...body, email, password };
      action = "signInWithPassword";
    }
    const response = await fetch(
      "http://" +
        host +
        "/identitytoolkit.googleapis.com/v1/accounts:" +
        action +
        "?key=demo",
      {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "content-type": "application/json" },
      },
    );
    const { idToken } = await response.json();
    assert.ok(idToken, "Missing emulator token");
    return idToken;
  }
  async function post(path, token, body = {}, status = 200) {
    const headers = { "content-type": "application/json" };
    if (token) headers.authorization = "Bearer " + token;
    const res = await fetch(base + "/v1/" + path, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const data = await res.json();
    assert.equal(res.status, status, path + " " + JSON.stringify(data));
    return data;
  }
  return {
    ...f,
    post,
    base,
    store,
    user,
    auth,
    async close() {
      server.close();
      await deleteApp(app);
    },
  };
}
