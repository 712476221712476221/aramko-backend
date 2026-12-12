export async function payForListing() {
  const Pi = (window as any).Pi;
  if (!Pi) throw new Error('افتح التطبيق من Pi Browser');
  await Pi.init({ version: '2.0', sandbox: false });
  const auth = await Pi.authenticate(['payments'], (p: any) => p);
  console.log('auth', auth.user.username);
  const payment = await Pi.createPayment({
    amount: 0.5,
    memo: 'اعرض منتجك مجانا - Aramko',
    metadata: { productId: 'listing_fee', type: 'listing_fee' },
  }, {
    onReadyForServerApproval: async (paymentId: string) => {
      await fetch('/api/payments/approve', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paymentId, metadata: { productId: 'listing_fee' } })
      });
    },
    onReadyForServerCompletion: async (paymentId: string, txid: string) => {
      const r = await fetch('/api/payments/complete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paymentId, txid, metadata: { productId: 'listing_fee' } })
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
    },
    onCancel: (paymentId: string) => { console.log('cancel', paymentId); },
    onError: (e: any) => { console.error(e); throw e; },
  });
  return payment;
}
