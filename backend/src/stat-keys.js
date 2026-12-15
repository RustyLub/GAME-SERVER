// Counters the game plugin may report. Sums add up across events; maxima keep the largest value.
export const SUM_KEYS = [
  "kills", "deaths", "pvpKills", "playtimeSeconds", "sessions", "resourcesGathered",
  "suicides", "headshots", "wounds", "bulletsFired", "bulletsHit",
  "wood", "stones", "metalOre", "sulfurOre", "hqmOre", "cloth",
  "blocksPlaced", "deployablesPlaced", "upgrades",
  "rocketsLaunched", "c4Thrown", "satchelsThrown", "explosivesThrown",
  "cratesLooted", "airdropsLooted", "barrelsBroken",
  "animalKills", "npcKills", "heliKills", "bradleyKills",
  "plantsHarvested", "fishCaught", "itemsCrafted", "vendingPurchases",
];
export const MAX_KEYS = ["longestKill"];

const whole = (value, max) => Number.isInteger(value) && value > 0 && value <= max;

// Keeps only known keys with sane positive integers.
export function cleanPlayerStats(entry) {
  const add = {};
  const max = {};
  for (const key of SUM_KEYS) if (whole(entry?.add?.[key], 100000000)) add[key] = entry.add[key];
  for (const key of MAX_KEYS) if (whole(entry?.max?.[key], 100000)) max[key] = entry.max[key];
  return { add, max };
}
