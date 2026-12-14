import { Request, Response } from 'express';

// Pi Mainnet - Real Payments
// يقبل أي منتج، وأي مبلغ، ما يرفض 0.5 Pi

const PI_API = 'https://api.minepi.com/v2';

async function piCall(path: string, method: string, body?: any) {
  const res = await fetch(PI_API + path, {
    method,
    headers: {
      'Authorization': `Key ${process.env.PI_API_KEY || ''}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

export async function approvePayment(req: Request, res: Response) {
  try {
    const { paymentId } = req.body;
    if (!paymentId) return res.status(400).json({ error: 'paymentId required' });
    // موافقة على الدفع في Pi
    await piCall(`/payments/${paymentId}/approve`, 'POST');
    return res.json({ success: true });
  } catch (e: any) {
    return res.status(500).json({ error: e.message });
  }
}

export async function completePayment(req: Request, res: Response) {
  try {
    const { paymentId, txid } = req.body;
    if (!paymentId || !txid) return res.status(400).json({ error: 'paymentId and txid required' });
    await piCall(`/payments/${paymentId}/complete`, 'POST', { txid });
    // هنا فعل المنتج: اعتبر رسوم النشر مدفوعة
    return res.json({ success: true, listingActivated: true });
  } catch (e: any) {
    return res.status(500).json({ error: e.message });
  }
}

export async function createPaymentRecord(req: Request, res: Response) {
  // للتوافق مع الواجهة القديمة - يقبل أي productId وأي amount
  const { amount, memo, metadata } = req.body;
  return res.json({ success: true, amount: amount || 0.5, memo: memo || 'Listing fee', metadata: metadata || {} });
}

export default function mountPaymentsEndpoints(router: any) {
  router.post('/approve', approvePayment);
  router.post('/complete', completePayment);
  router.post('/create', createPaymentRecord);
}
