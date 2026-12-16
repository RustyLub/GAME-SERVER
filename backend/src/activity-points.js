export const PLAYTIME_REWARD_INTERVAL_SEC=3600;
export function calculateActivityReward(unrewardedPlaytimeSec,deltaSec,baseRate=100,multiplier=1){const pending=Math.max(0,Number(unrewardedPlaytimeSec)||0),delta=Math.max(0,Number(deltaSec)||0),rate=Number.isFinite(Number(baseRate))?Math.max(0,Math.min(1000000,Number(baseRate))):100,factor=[1,1.5,2].includes(Number(multiplier))?Number(multiplier):1,total=pending+delta,hoursToReward=Math.floor(total/3600);return{hoursToReward,amount:Math.floor(hoursToReward*rate*factor),unrewardedPlaytimeSec:total%3600};}
export function getPlaytimeDelta(previous,current){const p=Math.max(0,Number(previous)||0),c=Math.max(0,Number(current)||0);return c<p?c:c-p;}

export function queueActivityReward(transaction,playerRef,existing,deltaSec,settings,eventKey,steamId64,FieldValue){
 const reward=calculateActivityReward(existing?.unrewardedPlaytimeSec,deltaSec,settings?.baseRate??100,settings?.multiplier??1);
 transaction.set(playerRef,{steamId64,unrewardedPlaytimeSec:reward.unrewardedPlaytimeSec,activityPoints:FieldValue.increment(reward.amount),activityPointsUpdatedAt:FieldValue.serverTimestamp()},{merge:true});
 if(reward.amount>0){const history=playerRef.collection("pointsHistory").doc(String(eventKey)+"-"+steamId64);transaction.set(history,{id:history.id,uid:"steam_"+steamId64,steamId64,type:"playtime",amount:reward.amount,reason:reward.hoursToReward+" ч. активной игры",createdAt:FieldValue.serverTimestamp()});}
 return reward;
}
export function serializeActivityLeaderboard(docs,sanitizeName=(value)=>typeof value==="string"?value:""){
 return docs.slice(0,20).map(doc=>({displayName:sanitizeName(doc.data()?.displayName)||"Игрок",activityPoints:Math.max(0,Number(doc.data()?.activityPoints)||0)}));
}
