import { isAdmin, json, readJson } from "../_lib/auth.js";
const API = "https://api.shipkia.com/oms";
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[c]));
const clean = (v,n=300) => typeof v === "string" ? v.trim().slice(0,n) : "";
async function callShipkia(env,path,opts={}) {
  if (!env.SHIPKIA_API_KEY) throw new Error("SHIPKIA_API_KEY Cloudflare Secret is not configured.");
  const r=await fetch(API+path,{...opts,headers:{"x-api-key":env.SHIPKIA_API_KEY,"Accept":"application/json",...(opts.headers||{})}});
  const raw=await r.text(); let d={}; try { d=JSON.parse(raw); } catch { d={message:raw.slice(0,500)}; }
  if(!r.ok || d.success===false) throw new Error(d.message||d.error||`Shipkia API error (${r.status})`);
  return d;
}
export async function onRequestPost({request,env}) {
  if(!(await isAdmin(request,env))) return json({error:"Admin login required."},401);
  const data=await readJson(request)||{}; const action=clean(data.action,30);
  try {
    if(action==="serviceability") {
      const pincode=clean(data.pincode,10); if(!/^\d{6}$/.test(pincode)) return json({error:"Valid 6 digit delivery PIN required."},400);
      return json(await callShipkia(env,"/shipping/serviceability",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({pincode})}));
    }
    const orderId=Number(data.order_id); if(!Number.isInteger(orderId)||orderId<1) return json({error:"Valid order ID required."},400);
    const order=await env.DB.prepare("SELECT * FROM orders WHERE id=?").bind(orderId).first(); if(!order) return json({error:"Order not found."},404);
   
if(action==="create_order") {
  if(order.shipkia_order_id) {
    return json({
      error:"Shipkia order already created: "+order.shipkia_order_id
    },409);
  }

  const {results:items=[]}=await env.DB.prepare(
    "SELECT product_name,quantity,unit_price FROM order_items WHERE order_id=?"
  ).bind(orderId).all();

  if(!items.length) {
    return json({error:"Order items not found."},400);
  }

  if(!env.SHIPKIA_WEBHOOK_URL || !env.SHIPKIA_WEBHOOK_KEY) {
    throw new Error("ShipKia webhook URL or key is missing.");
  }

  const phone=clean(order.mobile,20).replace(/\D/g,"");
  const isCOD=order.payment_method==="COD";

  const body={
    delivery_full_name:clean(order.customer_name,150),
    delivery_phone:phone,
    delivery_alternate_phone:"",
    delivery_address:clean(order.address,500),
    delivery_landmark:"",
    delivery_postal_code:clean(order.pincode,10),
    delivery_city:clean(order.city,100),
    delivery_state:clean(order.state,100),
    payment_method:isCOD?"cod":"prepaid",
    prepaid_amount:isCOD?0:Number(order.total_amount),
    shipping_charges:0,
    product_details:items.map(i=>({
      product_name:clean(i.product_name,200),
      unit_price:Number(i.unit_price),
      quantity:Number(i.quantity),
      hsn_code:"",
      weight:500
    })),
    length:20,
    breadth:15,
    height:10,
    dead_weight:500,
    notes:"Website order #"+clean(order.order_number,100)
  };

  const r=await fetch(env.SHIPKIA_WEBHOOK_URL,{
    method:"POST",
    headers:{
      "Content-Type":"application/json",
      "x-webhook-key":env.SHIPKIA_WEBHOOK_KEY
    },
    body:JSON.stringify(body)
  });

  const raw=await r.text();
  let response;
  try {
    response=JSON.parse(raw);
  } catch {
    throw new Error("Invalid ShipKia response: "+raw.slice(0,300));
  }

  const result=response.body || response;

  if(!r.ok || result.success!==true) {
    throw new Error(result.message || "ShipKia order creation failed.");
  }

  const sid=result.result?.id;

  if(!sid) {
    throw new Error("ShipKia did not return an order ID.");
  }

  await env.DB.prepare(
    "UPDATE orders SET shipkia_order_id=?, courier_status='Order Created' WHERE id=?"
  ).bind(String(sid),orderId).run();

  return json({
    ok:true,
    shipkia_order_id:sid,
    result
  });
}
    return json({ error: "Unsupported ShipKia action." }, 400);
  } catch (e) {
    return json({
      error: e.message || "ShipKia request failed."
    }, 502);
  }
}

