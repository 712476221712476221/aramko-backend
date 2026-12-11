import { Router } from "express";
import { ObjectId } from "mongodb";
import platformAPIClient from "../services/platformAPIClient";
import "../types/session";

function validId(value: any): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 200;
}

function sameAmount(a: any, b: any): boolean {
  const first = Number(a);
  const second = Number(b);
  return Number.isFinite(first) &&
    Number.isFinite(second) &&
    Math.abs(first - second) < 0.00000001;
}

async function reserveListing(
  collection: any,
  productId: string,
  uid: string,
  paymentId: string
): Promise<boolean> {
  const _id = new ObjectId(productId);

  const result = await collection.updateOne(
    { _id, status: "active" },
    {
      $set: {
        status: "reserved",
        reservedBy: uid,
        reservedPaymentId: paymentId,
        reservedAt: new Date(),
        updatedAt: new Date(),
      },
    }
  );

  if (result.modifiedCount === 1) return true;

  const current = await collection.findOne({ _id });

  return !!current &&
    (current.status === "reserved" || current.status === "sold") &&
    current.reservedBy === uid &&
    current.reservedPaymentId === paymentId;
}

async function markListingSold(
  collection: any,
  productId: string,
  uid: string,
  paymentId: string
): Promise<boolean> {
  const _id = new ObjectId(productId);

  const result = await collection.updateOne(
    {
      _id,
      status: "reserved",
      reservedBy: uid,
      reservedPaymentId: paymentId,
    },
    {
      $set: {
        status: "sold",
        soldAt: new Date(),
        updatedAt: new Date(),
      },
    }
  );

  if (result.matchedCount === 1) return true;

  const current = await collection.findOne({ _id });

  return !!current &&
    current.status === "sold" &&
    current.reservedBy === uid &&
    current.reservedPaymentId === paymentId;
}

async function releaseListing(
  collection: any,
  productId: string,
  uid: string,
  paymentId: string
): Promise<void> {
  await collection.updateOne(
    {
      _id: new ObjectId(productId),
      status: "reserved",
      reservedBy: uid,
      reservedPaymentId: paymentId,
    },
    {
      $set: {
        status: "active",
        updatedAt: new Date(),
      },
      $unset: {
        reservedBy: "",
        reservedPaymentId: "",
        reservedAt: "",
      },
    }
  );
}

export default function mountPaymentsEndpoints(router: Router) {
  router.post("/approve", async (req, res) => {
    const user = req.session.currentUser;

    if (!user?.uid) {
      return res.status(401).json({ error: "Sign in required" });
    }

    const paymentId = req.body?.paymentId;

    if (!validId(paymentId)) {
      return res.status(400).json({ error: "Invalid payment ID" });
    }

    try {
      const paymentResponse = await platformAPIClient.get(
        `/v2/payments/${encodeURIComponent(paymentId)}`
      );
      const payment = paymentResponse.data;

      if (payment.user_uid !== user.uid) {
        return res.status(403).json({ error: "Payment user mismatch" });
      }

      const productId = payment.metadata?.productId;

      if (typeof productId !== "string" || !ObjectId.isValid(productId)) {
        return res.status(400).json({ error: "Invalid product ID in payment" });
      }

      const listingCollection = req.app.locals.listingCollection;
      const orderCollection = req.app.locals.orderCollection;

      if (!listingCollection || !orderCollection) {
        return res.status(503).json({ error: "Database not ready" });
      }

      if (payment.status?.cancelled) {
        return res.status(400).json({ error: "Payment was cancelled" });
      }

      let order = await orderCollection.findOne({
        pi_payment_id: paymentId,
      });

      if (order) {
        if (order.user !== user.uid || order.product_id !== productId) {
          return res.status(409).json({
            error: "Payment is already linked to another order",
          });
        }

        if (order.paid) {
          return res.json({ message: "Payment already completed" });
        }

        if (order.cancelled) {
          return res.status(400).json({ error: "Payment was cancelled" });
        }
      }

      const listing = await listingCollection.findOne({
        _id: new ObjectId(productId),
      });

      if (!listing) {
        return res.status(404).json({ error: "Product not available" });
      }

      if (!sameAmount(payment.amount, listing.pricePi)) {
        return res.status(400).json({
          error: "Payment amount does not match product price",
        });
      }

      if (listing.sellerUid === user.uid) {
        return res.status(400).json({
          error: "You cannot buy your own listing",
        });
      }

      const reserved = await reserveListing(
        listingCollection,
        productId,
        user.uid,
        paymentId
      );

      if (!reserved) {
        return res.status(409).json({
          error: "Product is already reserved or sold",
        });
      }

      if (!order) {
        await orderCollection.insertOne({
          pi_payment_id: paymentId,
          product_id: productId,
          user: user.uid,
          sellerUid: listing.sellerUid,
          amount: listing.pricePi,
          txid: null,
          paid: false,
          approved: false,
          cancelled: false,
          created_at: new Date(),
        });
      }

      if (!payment.status?.developer_approved) {
        await platformAPIClient.post(
          `/v2/payments/${encodeURIComponent(paymentId)}/approve`
        );
      }

      await orderCollection.updateOne(
        { pi_payment_id: paymentId, user: user.uid },
        { $set: { approved: true, updated_at: new Date() } }
      );

      return res.json({ message: "Payment approved" });
    } catch (error: any) {
      console.error(
        "Payment approval failed:",
        error?.response?.data || error.message
      );
      return res.status(502).json({
        error: "Could not approve payment with Pi",
      });
    }
  });

  router.post("/complete", async (req, res) => {
    const user = req.session.currentUser;

    if (!user?.uid) {
      return res.status(401).json({ error: "Sign in required" });
    }

    const paymentId = req.body?.paymentId;
    const txid = req.body?.txid;

    if (!validId(paymentId) || !validId(txid)) {
      return res.status(400).json({
        error: "Invalid payment ID or transaction ID",
      });
    }

    try {
      const orderCollection = req.app.locals.orderCollection;
      const listingCollection = req.app.locals.listingCollection;

      if (!orderCollection || !listingCollection) {
        return res.status(503).json({ error: "Database not ready" });
      }

      const order = await orderCollection.findOne({
        pi_payment_id: paymentId,
        user: user.uid,
      });

      if (!order) {
        return res.status(404).json({
          error: "Order not found for this user",
        });
      }

      if (order.paid) {
        return res.json({ message: "Payment already completed" });
      }

      if (order.cancelled) {
        return res.status(400).json({ error: "Payment was cancelled" });
      }

      if (!order.approved) {
        return res.status(400).json({
          error: "Payment has not been approved",
        });
      }

      const paymentResponse = await platformAPIClient.get(
        `/v2/payments/${encodeURIComponent(paymentId)}`
      );
      const payment = paymentResponse.data;

      if (
        payment.user_uid !== user.uid ||
        payment.metadata?.productId !== order.product_id ||
        !sameAmount(payment.amount, order.amount)
      ) {
        return res.status(403).json({
          error: "Payment verification failed",
        });
      }

      if (payment.status?.cancelled) {
        return res.status(400).json({ error: "Payment was cancelled" });
      }

      const blockchainTxid = payment.transaction?.txid;

      if (!blockchainTxid || blockchainTxid !== txid) {
        return res.status(400).json({
          error: "Transaction ID mismatch",
        });
      }

      const listing = await listingCollection.findOne({
        _id: new ObjectId(order.product_id),
      });

      if (!listing || !sameAmount(listing.pricePi, order.amount)) {
        return res.status(400).json({
          error: "Product price verification failed",
        });
      }

      const reserved = await reserveListing(
        listingCollection,
        order.product_id,
        user.uid,
        paymentId
      );

      if (!reserved) {
        return res.status(409).json({
          error: "Product reservation does not belong to this payment",
        });
      }

      if (!payment.status?.developer_completed) {
        await platformAPIClient.post(
          `/v2/payments/${encodeURIComponent(paymentId)}/complete`,
          { txid }
        );
      }

      const sold = await markListingSold(
        listingCollection,
        order.product_id,
        user.uid,
        paymentId
      );

      if (!sold) {
        return res.status(409).json({
          error: "Payment completed but product sale update needs recovery",
        });
      }

      await orderCollection.updateOne(
        { pi_payment_id: paymentId, user: user.uid, paid: false },
        {
          $set: {
            txid,
            paid: true,
            completed_at: new Date(),
            updated_at: new Date(),
          },
        }
      );

      return res.json({ message: "Payment completed" });
    } catch (error: any) {
      console.error(
        "Payment completion failed:",
        error?.response?.data || error.message
      );
      return res.status(502).json({
        error: "Pi payment completion failed",
      });
    }
  });

  router.post("/incomplete", async (req, res) => {
    const user = req.session.currentUser;

    if (!user?.uid) {
      return res.status(401).json({ error: "Sign in required" });
    }

    const paymentId = req.body?.payment?.identifier;

    if (!validId(paymentId)) {
      return res.status(400).json({
        error: "Invalid incomplete payment",
      });
    }

    try {
      const orderCollection = req.app.locals.orderCollection;
      const listingCollection = req.app.locals.listingCollection;

      if (!orderCollection || !listingCollection) {
        return res.status(503).json({ error: "Database not ready" });
      }

      const order = await orderCollection.findOne({
        pi_payment_id: paymentId,
        user: user.uid,
      });

      if (!order) {
        return res.status(404).json({
          error: "Incomplete payment order not found",
        });
      }

      if (order.paid) {
        return res.json({ message: "Payment already completed" });
      }

      if (order.cancelled) {
        return res.status(400).json({ error: "Payment was cancelled" });
      }

      const paymentResponse = await platformAPIClient.get(
        `/v2/payments/${encodeURIComponent(paymentId)}`
      );
      const payment = paymentResponse.data;

      if (
        payment.user_uid !== user.uid ||
        payment.metadata?.productId !== order.product_id ||
        !sameAmount(payment.amount, order.amount)
      ) {
        return res.status(403).json({
          error: "Incomplete payment verification failed",
        });
      }

      if (payment.status?.cancelled) {
        return res.status(400).json({ error: "Payment was cancelled" });
      }

      const txid = payment.transaction?.txid;

      if (!txid) {
        return res.status(400).json({
          error: "Payment has no blockchain transaction yet",
        });
      }

      const listing = await listingCollection.findOne({
        _id: new ObjectId(order.product_id),
      });

      if (!listing || !sameAmount(listing.pricePi, order.amount)) {
        return res.status(400).json({
          error: "Product price verification failed",
        });
      }

      const reserved = await reserveListing(
        listingCollection,
        order.product_id,
        user.uid,
        paymentId
      );

      if (!reserved) {
        return res.status(409).json({
          error: "Product reservation does not belong to this payment",
        });
      }

      if (!payment.status?.developer_approved) {
        await platformAPIClient.post(
          `/v2/payments/${encodeURIComponent(paymentId)}/approve`
        );
      }

      if (!payment.status?.developer_completed) {
        await platformAPIClient.post(
          `/v2/payments/${encodeURIComponent(paymentId)}/complete`,
          { txid }
        );
      }

      const sold = await markListingSold(
        listingCollection,
        order.product_id,
        user.uid,
        paymentId
      );

      if (!sold) {
        return res.status(409).json({
          error: "Payment completed but product sale update needs recovery",
        });
      }

      await orderCollection.updateOne(
        { pi_payment_id: paymentId, user: user.uid, paid: false },
        {
          $set: {
            txid,
            paid: true,
            completed_at: new Date(),
            updated_at: new Date(),
          },
        }
      );

      return res.json({ message: "Incomplete payment recovered" });
    } catch (error: any) {
      console.error(
        "Incomplete payment recovery failed:",
        error?.response?.data || error.message
      );
      return res.status(502).json({
        error: "Could not recover incomplete payment",
      });
    }
  });

  router.post("/cancelled_payment", async (req, res) => {
    const user = req.session.currentUser;

    if (!user?.uid) {
      return res.status(401).json({ error: "Sign in required" });
    }

    const paymentId = req.body?.paymentId;

    if (!validId(paymentId)) {
      return res.status(400).json({ error: "Invalid payment ID" });
    }

    try {
      const orderCollection = req.app.locals.orderCollection;
      const listingCollection = req.app.locals.listingCollection;

      if (!orderCollection || !listingCollection) {
        return res.status(503).json({ error: "Database not ready" });
      }

      const order = await orderCollection.findOne({
        pi_payment_id: paymentId,
        user: user.uid,
      });

      if (!order) {
        return res.status(404).json({
          error: "Order not found for this user",
        });
      }

      if (order.paid) {
        return res.status(409).json({
          error: "A completed payment cannot be cancelled",
        });
      }

      await orderCollection.updateOne(
        {
          pi_payment_id: paymentId,
          user: user.uid,
          paid: false,
        },
        {
          $set: {
            cancelled: true,
            updated_at: new Date(),
          },
        }
      );

      await releaseListing(
        listingCollection,
        order.product_id,
        user.uid,
        paymentId
      );

      return res.json({
        message: "Payment cancellation recorded",
      });
    } catch (error: any) {
      console.error("Payment cancellation failed:", error?.message);
      return res.status(500).json({
        error: "Could not record payment cancellation",
      });
    }
  });
}
