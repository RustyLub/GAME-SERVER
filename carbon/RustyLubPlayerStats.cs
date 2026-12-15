using System;
using System.Collections.Generic;
using Newtonsoft.Json;
using Oxide.Core;
using Oxide.Core.Libraries;
using UnityEngine;

namespace Oxide.Plugins
{
    [Info("RustyLubPlayerStats", "Rusty.Lub", "1.1.0")]
    [Description("Collects public player statistics for the Rusty.Lub website.")]
    public class RustyLubPlayerStats : RustPlugin
    {
        private PluginConfig _config;
        private readonly Dictionary<ulong, DateTime> _sessions = new Dictionary<ulong, DateTime>();
        private readonly Dictionary<ulong, PlayerBuffer> _buffer = new Dictionary<ulong, PlayerBuffer>();
        private readonly HashSet<ulong> _lootedContainers = new HashSet<ulong>();
        private List<Dictionary<string, object>> _queue = new List<Dictionary<string, object>>();
        private Timer _queueTimer;
        private Timer _flushTimer;
        private bool _sending;
        private DateTime _lastWipeStartUtc = DateTime.MinValue;

        private class PlayerBuffer
        {
            public string DisplayName;
            public readonly Dictionary<string, int> Add = new Dictionary<string, int>();
            public int LongestKill;
        }

        private class PluginConfig
        {
            [JsonProperty("Stats API endpoint")]
            public string Endpoint = "https://YOUR-BACKEND-URL/internal/rust-stats/event";

            [JsonProperty("Ingestion secret")]
            public string Secret = "CHANGE_ME_TO_A_LONG_RANDOM_SECRET";

            [JsonProperty("Queue retry interval seconds")]
            public float RetryInterval = 15f;

            [JsonProperty("Flush interval seconds")]
            public float FlushInterval = 600f;
        }

        protected override void LoadDefaultConfig()
        {
            _config = new PluginConfig();
            SaveConfig();
        }

        protected override void LoadConfig()
        {
            base.LoadConfig();
            _config = Config.ReadObject<PluginConfig>() ?? new PluginConfig();
            if (string.IsNullOrWhiteSpace(_config.Endpoint) || string.IsNullOrWhiteSpace(_config.Secret))
                PrintWarning("Set the Stats API endpoint and ingestion secret in the plugin config.");
        }

        protected override void SaveConfig() => Config.WriteObject(_config, true);

        private bool IsValidSteamId(ulong id)
        {
            return id >= 76561197960265728UL && id <= 76561202255233023UL;
        }

        private void Init()
        {
            try
            {
                _queue = Interface.Oxide.DataFileSystem.ReadObject<List<Dictionary<string, object>>>(Name) ?? new List<Dictionary<string, object>>();
            }
            catch
            {
                _queue = new List<Dictionary<string, object>>();
            }
        }

        private void OnNewSave(string filename)
        {
            var now = DateTime.UtcNow;
            if ((now - _lastWipeStartUtc).TotalMinutes < 10) return;
            var moscow = now.AddHours(3);
            // Global wipe follows the monthly game update: first Thursday, possibly finishing after midnight.
            var isGlobal = (moscow.DayOfWeek == DayOfWeek.Thursday && moscow.Day <= 7)
                || (moscow.DayOfWeek == DayOfWeek.Friday && moscow.Day >= 2 && moscow.Day <= 8 && moscow.Hour < 6);
            StartWipePeriod(isGlobal ? "global" : "map");
        }

        private void OnServerInitialized()
        {
            foreach (var player in BasePlayer.activePlayerList)
                if (player != null && IsValidSteamId(player.userID))
                    _sessions[player.userID] = DateTime.UtcNow;

            _queueTimer = timer.Every(Mathf.Clamp(_config.RetryInterval, 5f, 120f), ProcessQueue);
            _flushTimer = timer.Every(Mathf.Clamp(_config.FlushInterval, 60f, 900f), FlushStats);
            ProcessQueue();
        }

        private void Unload()
        {
            FlushStats();
            _sessions.Clear();
            _queueTimer?.Destroy();
            _flushTimer?.Destroy();
            SaveQueue();
        }

        private void OnPlayerConnected(BasePlayer player)
        {
            if (player == null || !IsValidSteamId(player.userID)) return;
            _sessions[player.userID] = DateTime.UtcNow;
        }

        private void OnPlayerDisconnected(BasePlayer player, string reason)
        {
            if (player == null || !IsValidSteamId(player.userID)) return;
            AddPlaytime(player, DateTime.UtcNow);
            _sessions.Remove(player.userID);
        }

        private void AddPlaytime(BasePlayer player, DateTime now)
        {
            DateTime started;
            if (!_sessions.TryGetValue(player.userID, out started)) return;
            Add(player, "playtimeSeconds", (int)Math.Min(604800, (now - started).TotalSeconds));
            _sessions[player.userID] = now;
        }

        private PlayerBuffer Buffer(BasePlayer player)
        {
            if (player == null || !IsValidSteamId(player.userID)) return null;
            PlayerBuffer buffer;
            if (!_buffer.TryGetValue(player.userID, out buffer))
                _buffer[player.userID] = buffer = new PlayerBuffer();
            buffer.DisplayName = player.displayName;
            return buffer;
        }

        private void Add(BasePlayer player, string key, int amount = 1)
        {
            if (amount < 1) return;
            var buffer = Buffer(player);
            if (buffer == null) return;
            int current;
            buffer.Add.TryGetValue(key, out current);
            buffer.Add[key] = Math.Min(100000000, current + amount);
        }

        // Sends everything collected since the last flush, 40 players per request.
        private void FlushStats()
        {
            var now = DateTime.UtcNow;
            foreach (var player in BasePlayer.activePlayerList)
                if (player != null && IsValidSteamId(player.userID)) AddPlaytime(player, now);

            var batch = new List<object>();
            foreach (var pair in _buffer)
            {
                if (pair.Value.Add.Count == 0 && pair.Value.LongestKill == 0) continue;
                var max = new Dictionary<string, int>();
                if (pair.Value.LongestKill > 0) max["longestKill"] = pair.Value.LongestKill;
                batch.Add(new Dictionary<string, object>
                {
                    ["playerId"] = pair.Key.ToString(),
                    ["displayName"] = pair.Value.DisplayName,
                    ["add"] = pair.Value.Add,
                    ["max"] = max
                });
                if (batch.Count < 40) continue;
                EnqueueEvent("stats_batch", new Dictionary<string, object> { ["players"] = batch });
                batch = new List<object>();
            }
            if (batch.Count > 0) EnqueueEvent("stats_batch", new Dictionary<string, object> { ["players"] = batch });
            _buffer.Clear();
        }

        // All hooks below only observe the game and never change it.
        private void OnEntityDeath(BaseCombatEntity entity, HitInfo info)
        {
            if (entity == null) return;
            var victim = entity as BasePlayer;
            var attacker = info == null ? null : info.InitiatorPlayer;

            if (victim != null && IsValidSteamId(victim.userID))
            {
                Add(victim, "deaths");
                if (info != null && info.damageTypes.GetMajorityDamageType() == Rust.DamageType.Suicide)
                {
                    Add(victim, "suicides");
                    return;
                }
                if (attacker == null || attacker == victim || !IsValidSteamId(attacker.userID)) return;
                Add(attacker, "kills");
                Add(attacker, "pvpKills");
                if (info.isHeadshot) Add(attacker, "headshots");
                var buffer = Buffer(attacker);
                if (info.IsProjectile())
                    buffer.LongestKill = Math.Max(buffer.LongestKill, Mathf.RoundToInt(info.ProjectileDistance));
                return;
            }

            if (attacker == null || !IsValidSteamId(attacker.userID)) return;
            if (victim != null) { Add(attacker, "npcKills"); return; }

            var name = entity.ShortPrefabName;
            if (name == "bear" || name == "polarbear" || name == "boar" || name == "stag" || name == "wolf" || name == "wolf2"
                || name == "chicken" || name == "horse" || name == "crocodile" || name == "tiger" || name == "panther")
                Add(attacker, "animalKills");
            else if (name == "patrolhelicopter") Add(attacker, "heliKills");
            else if (name == "bradleyapc") Add(attacker, "bradleyKills");
            else if (name.Contains("barrel") && entity is LootContainer) Add(attacker, "barrelsBroken");
        }

        private void OnPlayerWound(BasePlayer player, HitInfo info)
        {
            var attacker = info == null ? null : info.InitiatorPlayer;
            if (player == null || attacker == null || attacker == player || !IsValidSteamId(player.userID)) return;
            Add(attacker, "wounds");
        }

        private void OnWeaponFired(BaseProjectile projectile, BasePlayer player, ItemModProjectile mod, ProtoBuf.ProjectileShoot shoot)
        {
            if (shoot != null && shoot.projectiles != null) Add(player, "bulletsFired", shoot.projectiles.Count);
        }

        private void OnPlayerAttack(BasePlayer attacker, HitInfo info)
        {
            var target = info == null ? null : info.HitEntity as BasePlayer;
            if (target != null && IsValidSteamId(target.userID) && info.IsProjectile()) Add(attacker, "bulletsHit");
        }

        private void OnDispenserGather(ResourceDispenser dispenser, BasePlayer player, Item item)
        {
            RecordGather(player, item);
        }

        private void OnDispenserBonus(ResourceDispenser dispenser, BasePlayer player, Item item)
        {
            RecordGather(player, item);
        }

        private void OnCollectiblePickup(CollectibleEntity collectible, BasePlayer player)
        {
            if (collectible == null || collectible.itemList == null) return;
            foreach (var itemAmount in collectible.itemList)
                if (itemAmount != null && itemAmount.itemDef != null)
                    RecordResource(player, itemAmount.itemDef.shortname, Mathf.CeilToInt(itemAmount.amount));
        }

        private void RecordGather(BasePlayer player, Item item)
        {
            if (item != null) RecordResource(player, item.info.shortname, item.amount);
        }

        private void RecordResource(BasePlayer player, string shortname, int amount)
        {
            Add(player, "resourcesGathered", amount);
            if (shortname == "wood") Add(player, "wood", amount);
            else if (shortname == "stones") Add(player, "stones", amount);
            else if (shortname == "metal.ore") Add(player, "metalOre", amount);
            else if (shortname == "sulfur.ore") Add(player, "sulfurOre", amount);
            else if (shortname == "hq.metal.ore") Add(player, "hqmOre", amount);
            else if (shortname == "cloth") Add(player, "cloth", amount);
        }

        private void OnEntityBuilt(Planner plan, GameObject go)
        {
            if (plan == null || go == null) return;
            var entity = go.ToBaseEntity();
            Add(plan.GetOwnerPlayer(), entity is BuildingBlock ? "blocksPlaced" : "deployablesPlaced");
        }

        private void OnStructureUpgrade(BaseCombatEntity entity, BasePlayer player, BuildingGrade.Enum grade)
        {
            Add(player, "upgrades");
        }

        private void OnRocketLaunched(BasePlayer player, BaseEntity entity)
        {
            Add(player, "rocketsLaunched");
        }

        private void OnExplosiveThrown(BasePlayer player, BaseEntity entity)
        {
            if (entity == null) return;
            var name = entity.ShortPrefabName;
            if (name == "explosive.timed.deployed") Add(player, "c4Thrown");
            else if (name == "explosive.satchel.deployed") Add(player, "satchelsThrown");
            else if (name != "grenade.beancan.deployed") return;
            Add(player, "explosivesThrown");
        }

        private void OnLootEntity(BasePlayer player, LootContainer container)
        {
            if (container == null || container.net == null) return;
            var name = container.ShortPrefabName;
            var airdrop = name == "supply_drop";
            if ((!airdrop && !name.Contains("crate")) || !_lootedContainers.Add(container.net.ID.Value)) return;
            Add(player, airdrop ? "airdropsLooted" : "cratesLooted");
        }

        private void OnGrowableGathered(GrowableEntity growable, Item item, BasePlayer player)
        {
            Add(player, "plantsHarvested");
        }

        private void OnFishCatch(Item fish, BaseFishingRod rod, BasePlayer player)
        {
            Add(player, "fishCaught");
        }

        private void OnItemCraftFinished(ItemCraftTask task, Item item, ItemCrafter crafter)
        {
            if (crafter != null) Add(crafter.owner, "itemsCrafted");
        }

        private void OnVendingTransaction(VendingMachine machine, BasePlayer buyer)
        {
            Add(buyer, "vendingPurchases");
        }

        [ConsoleCommand("rustylubstats.startwipe")]
        private void StartWipe(ConsoleSystem.Arg arg)
        {
            if (arg.Connection != null && arg.Connection.authLevel < 2)
            {
                arg.ReplyWith("Permission denied.");
                return;
            }
            var kind = arg.GetString(0, "map").ToLowerInvariant() == "global" ? "global" : "map";
            StartWipePeriod(kind);
            arg.ReplyWith("Rusty.Lub stats: new " + kind + " wipe period queued.");
        }

        private void StartWipePeriod(string kind)
        {
            var now = DateTime.UtcNow;
            if ((now - _lastWipeStartUtc).TotalMinutes < 10) return;
            _lastWipeStartUtc = now;
            // Send the old wipe's numbers before the new wipe begins.
            FlushStats();
            _lootedContainers.Clear();
            var wipeId = now.ToString("yyyyMMddHHmmss");
            var label = now.ToString("yyyy-MM-dd HH:mm") + " UTC";
            EnqueueEvent("wipe_start", new Dictionary<string, object>
            {
                ["wipeId"] = wipeId,
                ["wipeKind"] = kind,
                ["label"] = label
            });
        }

        private void EnqueueEvent(string type, Dictionary<string, object> values)
        {
            if (string.IsNullOrWhiteSpace(_config.Secret) || _config.Secret == "CHANGE_ME_TO_A_LONG_RANDOM_SECRET" ||
                string.IsNullOrWhiteSpace(_config.Endpoint) || _config.Endpoint.Contains("YOUR-BACKEND-URL"))
            {
                PrintWarning("Stats plugin is not configured. Event was not queued.");
                return;
            }

            var payload = new Dictionary<string, object>
            {
                ["eventId"] = Guid.NewGuid().ToString("N"),
                ["type"] = type
            };
            foreach (var pair in values) payload[pair.Key] = pair.Value;
            _queue.Add(payload);
            if (_queue.Count > 5000) _queue.RemoveAt(0);
            SaveQueue();
            ProcessQueue();
        }

        private void ProcessQueue()
        {
            if (_sending || _queue.Count == 0) return;
            if (string.IsNullOrWhiteSpace(_config.Secret) || _config.Secret == "CHANGE_ME_TO_A_LONG_RANDOM_SECRET") return;

            _sending = true;
            var payload = JsonConvert.SerializeObject(_queue[0]);
            var headers = new Dictionary<string, string>
            {
                ["Authorization"] = "Bearer " + _config.Secret,
                ["Content-Type"] = "application/json"
            };

            webrequest.Enqueue(_config.Endpoint, payload, (code, response) =>
            {
                _sending = false;
                if (code >= 200 && code < 300)
                {
                    if (_queue.Count > 0) _queue.RemoveAt(0);
                    SaveQueue();
                    ProcessQueue();
                }
                else
                {
                    PrintWarning("Stats API returned HTTP " + code + ". Event remains queued.");
                }
            }, this, RequestMethod.POST, headers, 10f);
        }

        private void SaveQueue()
        {
            Interface.Oxide.DataFileSystem.WriteObject(Name, _queue);
        }
    }
}