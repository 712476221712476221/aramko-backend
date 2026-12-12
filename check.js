
function filterCat(category, button) {
  document.querySelectorAll('#products .card').forEach(card => {
    card.style.display =
      category === 'all' || card.dataset.cat === category ? '' : 'none';
  });
  document.querySelectorAll('.filters button').forEach(btn => btn.classList.remove('active'));
  if (button) button.classList.add('active');
}

function payPi(product, amount) {
  alert('الدفع الحقيقي عبر Pi لم يتم ربطه بهذه الصفحة بعد. لم يتم خصم أي Pi. المنتج: ' + product + ' — السعر: ' + amount + ' Pi');
}

function orderItem(product) {
  alert('طلبك التجريبي: ' + product + '. لم يتم إرسال الطلب إلى الخادم بعد.');
}
async function loadProducts(){const g=document.getElementById("products"); const r=await fetch("https://aramko-backend-2.onrender.com/listings",{credentials:"include"}); const d=await r.json(); const items=d.listings||[]; if(items.length==0){g.innerHTML="<p style=text-align:center;padding:30px>المعرض فاضي. كن اول من يعرض منتجا!</p>"; return;} g.innerHTML=items.map(it=>"<div class=card><div class=in><b>"+it.title+"</b><p>"+it.category+"</p><div class=price>"+it.pricePi+" Pi</div><button class=buy onclick=payPi('"+it._id+"',"+it.pricePi+")>اشتري بـ Pi</button></div></div>").join("");} loadProducts();async function payPi(pid, amt){ try{ const pay=await window.Pi.createPayment({amount:Number(amt), memo:"Aramko", metadata:{productId:String(pid)}}, {onReadyForServerApproval: async (id)=>{ await fetch("https://aramko-backend-2.onrender.com/payments/approve",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({paymentId:id})}); }, onReadyForServerCompletion: async (id, txid)=>{ await fetch("https://aramko-backend-2.onrender.com/payments/complete",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({paymentId:id, txid:txid})}); alert("تم الدفع بنجاح"); loadProducts(); }, onCancel: ()=>alert("تم الغاء الدفع"), onError: (e)=>alert("خطأ: "+e.message)}); }catch(e){ alert("فشل الدفع: "+e.message); } }async function createListing(){ const t=document.getElementById("f_title").value; const pr=Number(document.getElementById("f_price").value); if(t==""||pr<=0){ alert("اكتب الاسم والسعر"); return; } const r=await fetch("https://aramko-backend-2.onrender.com/listings",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({title:t, category:"Other Products", pricePi:pr, description:"", images:[]})}); if(r.ok){ alert("تم نشر منتجك"); loadProducts(); } else { alert("سجل دخول اولا"); } }async function signInWithPi(){ try{ window.Pi.init({version:"2.0", sandbox:false}); const auth=await window.Pi.authenticate(["username","payments"], (pay)=>{}); const r=await fetch("https://aramko-backend-2.onrender.com/user/signin",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({authResult:auth})}); const d=await r.json(); if(r.ok){ document.getElementById("userInfo").textContent="مرحبا "+d.user.username; document.getElementById("sellBox").style.display="block"; alert("تم الدخول"); } else { alert("فشل الدخول"); } }catch(e){ alert("فشل الدخول: "+e.message); } } document.getElementById("piLogin").addEventListener("click", signInWithPi);