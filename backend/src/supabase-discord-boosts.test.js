import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseDiscordBoostsAdapter } from "./supabase-discord-boosts.js";
const json=(value)=>new Response(JSON.stringify(value),{status:200});
const makeAdapter=(fetchImpl)=>createSupabaseDiscordBoostsAdapter({projectUrl:"https://project.supabase.co",secretKey:"placeholder",now:()=>new Date("2026-12-17T12:00:00.000Z"),fetchImpl});
test("reserves Discord Boost checkout through PostgreSQL with request idempotency",async()=>{
 let call; const adapter=makeAdapter(async(url,options)=>{call={url:String(url),options};return json({existing:false,orderId:"4fa85f64-5717-4562-b3fc-2c963f66afa6",amount:144});});
 const result=await adapter.reserveOrder({userId:"11111111-1111-4111-8111-111111111111",steamId64:"76561199180387602",displayName:"Player",orderId:"4fa85f64-5717-4562-b3fc-2c963f66afa6",idempotencyKey:"a".repeat(64),requestHash:"b".repeat(64),amount:144,boostAmount:4,guildInvite:"https://discord.gg/example",expiresAt:"2026-12-17T13:00:00Z",termsVersion:"v1"});
 assert.equal(result.amount,144);assert.match(call.url,/rpc\/reserve_discord_boost_order$/);const body=JSON.parse(call.options.body);assert.equal(body.p_user_id,"11111111-1111-4111-8111-111111111111");assert.equal(body.p_boost_amount,4);
});
test("finalizes and fails Discord Boost orders through dedicated RPCs",async()=>{
 const calls=[];const adapter=makeAdapter(async(url,options)=>{calls.push({url:String(url),options});return json(true);});
 assert.equal(await adapter.finalizeOrder({userId:"11111111-1111-4111-8111-111111111111",orderId:"order-1",providerTransactionId:"txn",providerStatus:"PENDING",redirectUrl:"https://pay.example/1",paymentMethod:2}),true);
 assert.equal(await adapter.failOrder({userId:"11111111-1111-4111-8111-111111111111",orderId:"order-1"}),true);
 assert.match(calls[0].url,/rpc\/finalize_discord_boost_order$/);assert.match(calls[1].url,/rpc\/fail_discord_boost_order$/);
});
test("loads Discord Boost order and delivery and applies idempotent callbacks",async()=>{
 const calls=[];const adapter=makeAdapter(async(url,options)=>{calls.push({url:String(url),options});if(String(url).includes("/orders?"))return json([{id:"order-1",user_id:"11111111-1111-4111-8111-111111111111",status:"pending",product_type:"discord_boosts_month1",amount:"144",currency:"RUB",provider:"platega",provider_transaction_id:"txn",payload:{steamId64:"76561199180387602",boostAmount:4,guildInvite:"https://discord.gg/example"}}]);if(String(url).includes("/discord_boost_deliveries?"))return json([{id:"order-1",status:"PROCESSING",payload:{holdBoostOrderId:"hb-1",progress:2}}]);return json({ok:true,shouldSubmit:true});});
 const order=await adapter.getOrder("order-1");assert.equal(order.boostAmount,4);const delivery=await adapter.getDelivery("order-1");assert.equal(delivery.holdBoostOrderId,"hb-1");
 const event=await adapter.applyPaymentEvent({orderId:"order-1",providerTransactionId:"txn",providerStatus:"CONFIRMED",eventKey:"event-key",refundedAmount:0,fullyRefunded:false});assert.equal(event.shouldSubmit,true);assert.match(calls[2].url,/rpc\/apply_discord_boost_payment_event$/);
 await adapter.updateDelivery({orderId:"order-1",holdBoostOrderId:"hb-1",status:"PROCESSING",progress:2});assert.match(calls[3].url,/rpc\/update_discord_boost_delivery$/);
});
test("fails closed on database errors",async()=>{const adapter=makeAdapter(async()=>new Response("no",{status:503}));await assert.rejects(adapter.getOrder("order-1"),/supabase_discord_boosts_request_failed/);});