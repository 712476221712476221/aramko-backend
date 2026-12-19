import { Router } from "express";
import { ObjectId } from "mongodb";
import platformAPIClient from "../services/platformAPIClient";
import "../types/session";

function toObjectId(value: unknown): ObjectId | null {
  if (typeof value !== "string" || !ObjectId.isValid(value)) return null;
  try { return new ObjectId(value); } catch { return null; }
}

export default function mountPaymentsEndpoints(router: Router) {
  // ------- Approve -------
  router.post("/approve", async (req, res) => {
    try {
      const user = req.session.currentUser;
      if (!user?.uid) {
        return res.status(401).json({ error: "unauthorized", message: "User needs to sign in first" });
      }

      const paymentId = req.body?.paymentId;
      if (typeof paymentId !== "string" || !paymentId.trim()) {
        return res.status(400).json({ error: "paymentId_required" });
      }

      const orderCollection = req.app.locals.orderCollection;
      const listingCollection = req.app.locals.listingCollection;
      if (!orderCollection || !listingCollection) {
        return res.status(503).json({ error: "service_unavailable" });
      }

      // Idempotency
      const existing = await orderCollection.findOne({ pi_payment_id: paymentId });
      if (existing) {
        if (existing.user !== user.uid) return res.status(403).json({ error: "forbidden" });
        return res.status(200).json({ success: true, alreadyProcessed: true });
      }

      // Verify with Pi
      const paymentResp = await platformAPIClient.get(`/v2/payments/${paymentId}`);
      const payment = paymentResp.data;
      if (!payment || typeof payment !== "object") {
        return res.status(502).json({ error: "pi_unreachable" });
      }

      const productId = payment.metadata?.productId;
      const listingObjectId = toObjectId(productId);
      if (!listingObjectId) {
        return res.status(400).json({ error: "invalid_product" });
      }

      const listing = await listingCollection.findOne({ _id: listingObjectId });
      if (!listing) return res.status(404).json({ error: "listing_not_found" });
      if (listing.status && listing.status !== "active") {
        return res.status(409).json({ error: "listing_not_active" });
      }

      const paymentAmount = Number(payment.amount);
      const expected = Number(listing.pricePi);
      if (!Number.isFinite(paymentAmount) || !Number.isFinite(expected) ||
          Math.abs(paymentAmount - expected) > 1e-6) {
        return res.status(400).json({ error: "amount_mismatch", expected, got: paymentAmount });
      }

      await orderCollection.insertOne({
        pi_payment_id: paymentId,
        product_id: productId,
        listing_id: listingObjectId,
        seller_uid: listing.sellerUid || listing.userUid || listing.ownerUid || null,
        user: user.uid,
        username: user.username,
        amount: paymentAmount,
        txid: null,
        paid: false,
        cancelled: false,
        created_at: new Date(),
      });

      await platformAPIClient.post(`/v2/payments/${paymentId}/approve`);

      return res.status(200).json({ success: true });
    } catch (err: any) {
      const status = err?.response?.status;
      const message = err?.response?.data?.error || err?.message || "approve_failed";
      console.error("approve error:", status, message);
      return res.status(502).json({ error: "approve_failed", message });
    }
  });

  // ------- Complete -------
  router.post("/complete", async (req, res) => {
    try {
      const user = req.session.currentUser;
      if (!user?.uid) {
        return res.status(401).json({ error: "unauthorized", message: "User needs to sign in first" });
      }

      const paymentId = req.body?.paymentId;
      const txid = req.body?.txid;
      if (typeof paymentId !== "string" || typeof txid !== "string" || !paymentId || !txid) {
        return res.status(400).json({ error: "paymentId_and_txid_required" });
      }

      const orderCollection = req.app.locals.orderCollection;
      const listingCollection = req.app.locals.listingCollection;
      if (!orderCollection || !listingCollection) {
        return res.status(503).json({ error: "service_unavailable" });
      }

      const order = await orderCollection.findOne({ pi_payment_id: paymentId });
      if (!order) return res.status(404).json({ error: "order_not_found" });
      if (order.user !== user.uid) return res.status(403).json({ error: "forbidden" });
      if (order.cancelled) return res.status(409).json({ error: "order_cancelled" });
      if (order.paid) return res.status(200).json({ success: true, alreadyCompleted: true });

      const paymentResp = await platformAPIClient.get(`/v2/payments/${paymentId}`);
      const status = paymentResp.data?.status;
      if (status !== "approved" && status !== "completed") {
        return res.status(409).json({ error: "payment_not_approved", status });
      }

      await platformAPIClient.post(`/v2/payments/${paymentId}/complete`, { txid });

      await orderCollection.updateOne(
        { pi_payment_id: paymentId },
        { $set: { txid, paid: true, paid_at: new Date() } }
      );

      if (order.listing_id) {
        await listingCollection.updateOne(
          { _id: order.listing_id, status: "active" },
          { $set: { status: "sold", buyerUid: user.uid, soldAt: new Date(), txid } }
        );
      }

      return res.status(200).json({ success: true, listingActivated: true });
    } catch (err: any) {
      const status = err?.response?.status;
      const message = err?.response?.data?.error || err?.message || "complete_failed";
      console.error("complete error:", status, message);
      return res.status(502).json({ error: "complete_failed", message });
    }
  });

  // ------- Incomplete (server-side completion if client drops) -------
  router.post("/incomplete", async (req, res) => {
    try {
      const payment = req.body?.payment;
      const paymentId = payment?.identifier;
      const txid = payment?.transaction?.txid;
      if (!paymentId) return res.status(400).json({ error: "invalid_payload" });

      const orderCollection = req.app.locals.orderCollection;
      if (!orderCollection) return res.status(503).json({ error: "service_unavailable" });

      const order = await orderCollection.findOne({ pi_payment_id: paymentId });
      if (!order) return res.status(404).json({ error: "order_not_found" });

      await orderCollection.updateOne(
        { pi_payment_id: paymentId },
        { $set: { txid: txid || order.txid, paid: true, paid_at: new Date(), incomplete_handled: true } }
      );
      if (txid) {
        await platformAPIClient.post(`/v2/payments/${paymentId}/complete`, { txid });
      }
      return res.status(200).json({ success: true });
    } catch (err: any) {
      console.error("incomplete error:", err?.message);
      return res.status(500).json({ error: "internal_error" });
    }
  });

  // ------- Cancelled -------
  router.post("/cancelled_payment", async (req, res) => {
    try {
      const paymentId = req.body?.paymentId;
      if (!paymentId) return res.status(400).json({ error: "paymentId_required" });
      const orderCollection = req.app.locals.orderCollection;
      if (!orderCollection) return res.status(503).json({ error: "service_unavailable" });

      await orderCollection.updateOne(
        { pi_payment_id: paymentId },
        { $set: { cancelled: true, cancelled_at: new Date() } }
      );
      return res.status(200).json({ success: true });
    } catch {
      return res.status(500).json({ error: "internal_error" });
    }
  });
}
