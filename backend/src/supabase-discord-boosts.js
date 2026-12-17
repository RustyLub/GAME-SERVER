import { randomUUID } from "node:crypto";
function iso(value) { if (!value) return null; const time = Date.parse(value); return Number.isFinite(time) ? new Date(time).toISOString() : null; }
export function createSupabaseDiscordBoostsAdapter({ projectUrl, secretKey, fetchImpl = fetch, now = () => new Date() }) {
 const baseUrl = String(projectUrl || "").replace(/\/$/, "");
 if (!/^https:\/\//.test(baseUrl) || !secretKey) throw new Error("Supabase Discord Boosts adapter is not configured");
 async function request(path, options = {}) {
  let response;
  try { response = await fetchImpl(baseUrl + "/rest/v1/" + path, { ...options, headers: { apikey: secretKey, Authorization: "Bearer " + secretKey, Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) }, signal: AbortSignal.timeout(5000), cache: "no-store" }); }
  catch { throw new Error("supabase_discord_boosts_unavailable"); }
  if (!response.ok) throw new Error("supabase_discord_boosts_request_failed");
  const body = await response.text(); return body ? JSON.parse(body) : [];
 }
 async function rpc(name,args) { return request("rpc/"+name,{method:"POST",body:JSON.stringify(args)}); }
 async function reserveOrder({userId,steamId64,displayName,orderId=randomUUID(),idempotencyKey,requestHash,amount,boostAmount,guildInvite,expiresAt,termsVersion}) {
  return rpc("reserve_discord_boost_order",{p_user_id:userId,p_steam_id64:steamId64,p_display_name:displayName||"Rusty.Lub Player",p_order_id:orderId,p_idempotency_key:idempotencyKey,p_request_hash:requestHash,p_amount:amount,p_boost_amount:boostAmount,p_guild_invite:guildInvite,p_expires_at:iso(expiresAt),p_terms_version:termsVersion,p_now:now().toISOString()});
 }
 async function finalizeOrder({userId,orderId,providerTransactionId,providerStatus,redirectUrl,paymentMethod}) { return rpc("finalize_discord_boost_order",{p_user_id:userId,p_order_id:orderId,p_provider_transaction_id:providerTransactionId,p_provider_status:providerStatus||"PENDING",p_redirect_url:redirectUrl,p_payment_method:String(paymentMethod),p_now:now().toISOString()}); }
 async function failOrder({userId,orderId}) { return rpc("fail_discord_boost_order",{p_user_id:userId,p_order_id:orderId,p_now:now().toISOString()}); }
 async function getOrder(orderId) {
  const rows=await request("orders?"+new URLSearchParams({select:"id,user_id,status,product_type,amount,currency,provider,provider_transaction_id,provider_status,redirect_url,payment_method,expires_at,created_at,payload",id:"eq."+String(orderId),product_type:"eq.discord_boosts_month1",limit:"1"}).toString());
  const row=rows?.[0]; if(!row)return null; const payload=row.payload&&typeof row.payload==="object"?row.payload:{};
  return {id:row.id,userId:row.user_id,status:row.status,product:row.product_type,amount:Number(row.amount),currency:row.currency,provider:row.provider,providerTransactionId:row.provider_transaction_id,providerStatus:row.provider_status,redirectUrl:row.redirect_url,paymentMethod:row.payment_method,expiresAt:iso(row.expires_at),createdAt:iso(row.created_at),steamId64:payload.steamId64,displayName:payload.displayName,boostAmount:Number(payload.boostAmount),boostMonths:Number(payload.boostMonths)||1,guildInvite:payload.guildInvite,boostStatus:payload.boostStatus||null,boostProgress:payload.boostProgress??null,...payload};
 }
 async function getDelivery(orderId) {
  const rows=await request("discord_boost_deliveries?"+new URLSearchParams({select:"id,status,payload,created_at,updated_at",id:"eq."+String(orderId),limit:"1"}).toString());
  const row=rows?.[0]; if(!row)return null; const payload=row.payload&&typeof row.payload==="object"?row.payload:{};
  return {id:row.id,status:row.status,...payload,createdAt:iso(row.created_at),updatedAt:iso(row.updated_at)};
 }
 async function applyPaymentEvent({orderId,providerTransactionId,providerStatus,eventKey,refundId=null,refundedAmount=0,fullyRefunded=false}) { return rpc("apply_discord_boost_payment_event",{p_order_id:orderId,p_provider_transaction_id:providerTransactionId,p_provider_status:providerStatus,p_event_key:eventKey,p_refund_id:refundId,p_refunded_amount:refundedAmount,p_fully_refunded:fullyRefunded,p_now:now().toISOString()}); }
 async function updateDelivery({orderId,holdBoostOrderId=null,status,progress=null,failureCode=null}) { return rpc("update_discord_boost_delivery",{p_order_id:orderId,p_holdboost_order_id:holdBoostOrderId,p_status:status,p_progress:progress,p_failure_code:failureCode,p_now:now().toISOString()}); }
 return {reserveOrder,finalizeOrder,failOrder,getOrder,getDelivery,applyPaymentEvent,updateDelivery};
}