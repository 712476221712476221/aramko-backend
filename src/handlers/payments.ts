import { Router, Request, Response } from "express";

const PI_API = "https://api.minepi.com/v2";

async function piCall(path: string, method: string, body?: any) {
  const res = await fetch(PI_API + path, {
    method,
    headers: {
      "Authorization": "Key " + (process.env.PI_API_KEY || ""),
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || data.message || ("Pi API error " + res.status));
  }
  return data;
}

export async function approvePayment(req: Request, res: Response) {
  try {
    const paymentId = req.body.paymentId;
    if (!paymentId) return res.status(400).json({ error: "paymentId required" });
    await piCall("/payments/" + paymentId + "/approve", "POST");
    return res.json({ success: true });
  } catch (e: any) {
    return res.status(500).json({ error: e.message });
  }
}

export async function completePayment(req: Request, res: Response) {
  try {
    const paymentId = req.body.paymentId;
    const txid = req.body.txid;
    if (!paymentId || !txid) return res.status(400).json({ error: "paymentId and txid required" });
    await piCall("/payments/" + paymentId + "/complete", "POST", { txid });
    return res.json({ success: true, listingActivated: true });
  } catch (e: any) {
    return res.status(500).json({ error: e.message });
  }
}

export async function createPaymentRecord(req: Request, res: Response) {
  const amount = req.body.amount;
  const memo = req.body.memo;
  const metadata = req.body.metadata;
  return res.json({ success: true, amount: amount || 0.5, memo: memo || "Listing fee", metadata: metadata || {} });
}

export default function mountPaymentsEndpoints(router: Router) {
  router.post("/approve", approvePayment);
  router.post("/complete", completePayment);
  router.post("/create", createPaymentRecord);
}
