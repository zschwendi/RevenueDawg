import { createHash, randomUUID } from "node:crypto";
import { access, check, credit, newer } from "./model.js";

export const customerId = (uid) =>
  createHash("sha256").update(uid).digest("hex");
const rows = (snap) => snap.docs.map((d) => d.data());
export class Ledger {
  constructor(db, environment) {
    this.db = db;
    this.root = db.collection("revenueDawg").doc(environment);
    this.collection = (k) => this.root.collection(k);
    this.customer = (id) => this.collection("customers").doc(id);
  }
  async identify(id) {
    return this.db.runTransaction(async (tx) => {
      const ref = this.customer(id),
        c = (await tx.get(ref)).data();
      if (c) return c.token;
      const token = randomUUID();
      tx.create(ref, { token, createdAt: Date.now() });
      tx.create(this.collection("bindings").doc(token), { customer: id });
      return token;
    });
  }
  async snapshot(id) {
    const ref = this.customer(id);
    return this.db.runTransaction(
      async (tx) => {
        const c = (await tx.get(ref)).data();
        check(c, "unknown_customer", 404);
        const grants = rows(await tx.get(ref.collection("grants")));
        const balances = rows(await tx.get(ref.collection("balances")));
        const asOf = Date.now();
        return {
          customer: id,
          environment: this.root.id,
          asOf,
          entitlements: access(grants, asOf),
          balances,
          subscriptions: grants.filter((g) => g.type === "subscription"),
        };
      },
      { readOnly: true },
    );
  }
  async observe(event, outcome) {
    const ref = this.collection("events").doc(event.id);
    return this.db.runTransaction(async (tx) => {
      if ((await tx.get(ref)).exists) return { outcome: "duplicate" };
      tx.create(ref, { ...event, outcome, receivedAt: Date.now() });
      return { outcome };
    });
  }
  async record(sale, expected, event = null) {
    const { token, ...t } = sale;
    const eventRef = event ? this.collection("events").doc(event.id) : null;
    const chain = this.collection("chains").doc(t.original);
    const transaction = this.collection("transactions").doc(t.id);
    return this.db.runTransaction(async (tx) => {
      if (eventRef && (await tx.get(eventRef)).exists)
        return { outcome: "duplicate" };
      const binding = (
        await tx.get(this.collection("bindings").doc(token))
      ).data();
      const id = binding?.customer;
      check(id && (!expected || expected === id), "owner_mismatch", 403);
      const customer = this.customer(id);
      check(
        (await tx.get(customer)).data()?.token === token,
        "owner_mismatch",
        403,
      );
      const owner = (await tx.get(chain)).data();
      check(
        !owner || (owner.customer === id && owner.type === t.type),
        "chain_conflict",
        409,
      );
      const previous = (await tx.get(transaction)).data();
      if (previous)
        check(
          previous.customer === id &&
            previous.original === t.original &&
            previous.product === t.product &&
            previous.entitlement === t.entitlement &&
            previous.units === t.units,
          "transaction_conflict",
          409,
        );
      const money = t.type === "consumable";
      const ref = money
        ? customer.collection("balances").doc(t.entitlement)
        : customer.collection("grants").doc(t.original);
      const prior = (await tx.get(ref)).data();
      let outcome = "stale";
      if (newer(t, previous)) {
        outcome = "recorded";
        if (!owner) tx.create(chain, { customer: id, type: t.type });
        tx.set(transaction, { ...t, customer: id, updatedAt: Date.now() });
        if (money) {
          const balance = (prior?.balance ?? 0) + credit(t) - credit(previous);
          check(Number.isSafeInteger(balance), "balance_overflow", 409);
          tx.set(ref, { id: t.entitlement, balance });
        } else if (newer(t, prior)) tx.set(ref, t);
      }
      if (eventRef)
        tx.create(eventRef, {
          ...event,
          customer: id,
          transaction: t.id,
          outcome,
          receivedAt: Date.now(),
        });
      return { outcome, transaction: t.id, customer: id };
    });
  }
  async spend(id, { entitlement, amount, key }) {
    const ref = this.customer(id).collection("balances").doc(entitlement);
    const spend = this.customer(id).collection("spends").doc(key.toLowerCase());
    return this.db.runTransaction(async (tx) => {
      const prev = (await tx.get(spend)).data();
      if (prev) {
        check(
          prev.entitlement === entitlement && prev.amount === amount,
          "key_reuse",
          409,
        );
        return prev;
      }
      const wallet = (await tx.get(ref)).data();
      check(wallet && wallet.balance >= amount, "insufficient_balance", 409);
      const receipt = {
        entitlement,
        amount,
        key: key.toLowerCase(),
        balance: wallet.balance - amount,
        spentAt: Date.now(),
      };
      tx.update(ref, { balance: receipt.balance });
      tx.create(spend, receipt);
      return receipt;
    });
  }
  async page(kind, cursor, customer) {
    let query = this.collection(kind);
    if (customer) query = query.where("customer", "==", customer);
    query = query.orderBy("__name__");
    if (cursor) query = query.startAfter(cursor);
    const docs = (await query.limit(51).get()).docs;
    return {
      items: docs.slice(0, 50).map((d) => ({ key: d.id, ...d.data() })),
      next: docs.length > 50 ? docs[49].id : null,
    };
  }
  async paywall(placement) {
    const data = (
      await this.collection("paywalls").doc(placement).get()
    ).data();
    return {
      placement,
      revision: data?.revision ?? 0,
      variants: data?.variants ?? [],
    };
  }
  async setPaywall({ placement, revision, variants }) {
    const ref = this.collection("paywalls").doc(placement);
    return this.db.runTransaction(async (tx) => {
      const previous = (await tx.get(ref)).data();
      check((previous?.revision ?? 0) === revision, "paywall_conflict", 409);
      const value = { revision: revision + 1, variants };
      tx.set(ref, { ...value, updatedAt: Date.now() });
      return { placement, ...value };
    });
  }
  async audit(actor, action, target, allowed, fn) {
    const log = this.collection("audit").doc();
    await log.create({
      actor,
      action,
      target,
      at: Date.now(),
      result: allowed ? "started" : "denied",
    });
    check(allowed, "admin_required", 403);
    try {
      const data = await fn();
      await log.update({ result: "ok", completedAt: Date.now() });
      return data;
    } catch (e) {
      await log.update({ result: "failed", completedAt: Date.now() });
      throw e;
    }
  }
}
