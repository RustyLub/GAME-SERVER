using System;
using System.Collections.Generic;
using Newtonsoft.Json;
using Oxide.Core;
using Oxide.Core.Libraries;
using UnityEngine;

namespace Oxide.Plugins
{
    [Info("RustyLubPlayerStats", "Rusty.Lub", "2.0.0")]
    [Description("Collects Rust player statistics and reliably sends them to the Rusty.Lub website.")]
    public class RustyLubPlayerStats : RustPlugin
    {
        private const int BatchSize = 40;
        private const int MaxQueueSize = 10000;
        private const int FlushSeconds = 60;
        private const string DefaultEndpoint = "https://rustylub-auth.onrender.com/internal/rust-stats/event";
        private const string DefaultSecret = "CHANGE_ME_TO_A_LONG_RANDOM_SECRET";

        private PluginConfig _config;
        private readonly Dictionary<ulong, PlayerBuffer> _buffer = new Dictionary<ulong, PlayerBuffer>();
        private readonly Dictionary<ulong, DateTime> _sessions = new Dictionary<ulong, DateTime>();
        private readonly HashSet<ulong> _lootedContainers = new HashSet<ulong>();
        private List<Dictionary<string, object>> _queue = new List<Dictionary<string, object>>();
        private Timer _retryTimer;
        private Timer _flushTimer;
        private bool _sending;
        private bool _flushInProgress;
        private DateTime _lastWipeStartUtc = DateTime.MinValue;

        private class PluginConfig
        {
            [JsonProperty("Stats API endpoint")]
            public string Endpoint = DefaultEndpoint;

            [JsonProperty("Ingestion secret")]
            public string Secret = DefaultSecret;

            [JsonProperty("Queue retry interval seconds")]
            public float RetryInterval = 15f;

            [JsonProperty("Flush interval seconds")]
            public int FlushInterval = FlushSeconds;
        }

        private class PlayerBuffer
        {
            public string DisplayName;
            public readonly Dictionary<string, int> Add = new Dictionary<string, int>();
            public int LongestKill;
        }

        protected override void LoadDefaultConfig()
        {
            _config = new PluginConfig();
            SaveConfig();
        }

        protected override void LoadConfig()
        {
            base.LoadConfig();
            try
            {
                _config = Config.ReadObject<PluginConfig>();
            }
            catch (Exception ex)
            {
                PrintError("Config could not be read: " + ex.Message + ". A default config was created.");
                _config = new PluginConfig();
            }

            if (_config == null) _config = new PluginConfig();
            if (string.IsNullOrWhiteSpace(_config.Endpoint)) _config.Endpoint = DefaultEndpoint;
            if (_config.RetryInterval < 5f || _config.RetryInterval > 120f) _config.RetryInterval = 15f;
            // Temporary test interval: collect and submit every 60 seconds.
            _config.FlushInterval = FlushSeconds;
            SaveConfig();
        }

        protected override void SaveConfig()
        {
            Config.WriteObject(_config, true);
        }

        private void Init()
        {
            LoadQueue();
        }

        private void OnServerInitialized()
        {
            if (!IsConfigured())
            {
                PrintError("Statistics are disabled until a valid ingestion secret is set in the plugin config.");
            }

            foreach (BasePlayer player in BasePlayer.activePlayerList)
            {
                if (IsValidPlayer(player))
                {
                    _sessions[player.userID] = DateTime.UtcNow;
                }
            }

            _retryTimer = timer.Every(_config.RetryInterval, ProcessQueue);
            _flushTimer = timer.Every(FlushSeconds, FlushStats);
            PrintWarning("RustyLubPlayerStats 2.0.0 loaded. Statistics flush interval: " + FlushSeconds + " seconds. Pending events: " + _queue.Count + ".");
            ProcessQueue();
        }

        private void Unload()
        {
            // Save the current counters before the plugin is unloaded. The queue is persisted
            // before any network request, so a restart or timeout does not discard collected data.
            FlushStats();
            SaveQueue();
            if (_retryTimer != null) _retryTimer.Destroy();
            if (_flushTimer != null) _flushTimer.Destroy();
            _retryTimer = null;
            _flushTimer = null;
            _sending = false;
        }

        private bool IsValidPlayer(BasePlayer player)
        {
            return player != null && player.userID >= 76561197960265728UL && player.userID <= 76561202255233023UL;
        }

        private bool IsConfigured()
        {
            return _config != null &&
                !string.IsNullOrWhiteSpace(_config.Endpoint) &&
                _config.Endpoint.StartsWith("https://", StringComparison.OrdinalIgnoreCase) &&
                !_config.Endpoint.Contains("YOUR-BACKEND-URL") &&
                !string.IsNullOrWhiteSpace(_config.Secret) &&
                _config.Secret != DefaultSecret &&
                _config.Secret.Length >= 32;
        }

        private void LoadQueue()
        {
            try
            {
                List<Dictionary<string, object>> saved =
                    Interface.Oxide.DataFileSystem.ReadObject<List<Dictionary<string, object>>>(Name);
                _queue = saved ?? new List<Dictionary<string, object>>();
            }
            catch (Exception ex)
            {
                _queue = new List<Dictionary<string, object>>();
                PrintError("Could not restore the pending statistics queue: " + ex.Message);
            }
        }

        private bool SaveQueue()
        {
            try
            {
                Interface.Oxide.DataFileSystem.WriteObject(Name, _queue);
                return true;
            }
            catch (Exception ex)
            {
                PrintError("Could not save the pending statistics queue: " + ex.Message);
                return false;
            }
        }

        private PlayerBuffer GetBuffer(BasePlayer player)
        {
            if (!IsValidPlayer(player)) return null;

            PlayerBuffer result;
            if (!_buffer.TryGetValue(player.userID, out result))
            {
                result = new PlayerBuffer();
                _buffer[player.userID] = result;
            }

            result.DisplayName = player.displayName;
            return result;
        }

        private void Add(BasePlayer player, string key, int amount)
        {
            if (amount <= 0) return;

            PlayerBuffer data = GetBuffer(player);
            if (data == null) return;

            int current;
            data.Add.TryGetValue(key, out current);
            long total = (long)current + amount;
            data.Add[key] = (int)Math.Min(100000000L, total);
        }

        private void Add(BasePlayer player, string key)
        {
            Add(player, key, 1);
        }

        private void AddPlaytime(BasePlayer player, DateTime now)
        {
            if (!IsValidPlayer(player)) return;

            DateTime started;
            if (!_sessions.TryGetValue(player.userID, out started))
            {
                _sessions[player.userID] = now;
                return;
            }

            int seconds = (int)Math.Max(0, Math.Min(604800, (now - started).TotalSeconds));
            if (seconds > 0) Add(player, "playtimeSeconds", seconds);
            _sessions[player.userID] = now;
        }

        private void OnPlayerConnected(BasePlayer player)
        {
            if (!IsValidPlayer(player)) return;
            _sessions[player.userID] = DateTime.UtcNow;
            GetBuffer(player);
        }

        private void OnPlayerDisconnected(BasePlayer player, string reason)
        {
            if (!IsValidPlayer(player)) return;
            AddPlaytime(player, DateTime.UtcNow);
            _sessions.Remove(player.userID);
        }

        // Every minute, take a snapshot and enqueue it. Buffer counters are cleared
        // only after the persistent queue has been saved successfully.
        private void FlushStats()
        {
            if (_flushInProgress) return;
            if (!IsConfigured())
            {
                PrintWarning("Statistics flush skipped: configure a valid HTTPS endpoint and ingestion secret first. Collected counters remain in memory.");
                return;
            }

            _flushInProgress = true;
            try
            {
                DateTime now = DateTime.UtcNow;
                foreach (BasePlayer player in BasePlayer.activePlayerList)
                {
                    if (IsValidPlayer(player)) AddPlaytime(player, now);
                }

                if (_buffer.Count == 0) return;

                List<ulong> playerIds = new List<ulong>(_buffer.Keys);
                List<Dictionary<string, object>> newEvents = new List<Dictionary<string, object>>();
                List<object> batch = new List<object>();

                foreach (ulong playerId in playerIds)
                {
                    PlayerBuffer data;
                    if (!_buffer.TryGetValue(playerId, out data) || (data.Add.Count == 0 && data.LongestKill <= 0))
                        continue;

                    Dictionary<string, int> additions = new Dictionary<string, int>(data.Add);
                    Dictionary<string, int> maxima = new Dictionary<string, int>();
                    if (data.LongestKill > 0) maxima["longestKill"] = data.LongestKill;

                    Dictionary<string, object> row = new Dictionary<string, object>();
                    row["playerId"] = playerId.ToString();
                    row["displayName"] = data.DisplayName ?? "";
                    row["add"] = additions;
                    row["max"] = maxima;
                    batch.Add(row);

                    if (batch.Count == BatchSize)
                    {
                        newEvents.Add(CreateBatchEvent(batch));
                        batch = new List<object>();
                    }
                }

                if (batch.Count > 0) newEvents.Add(CreateBatchEvent(batch));
                if (newEvents.Count == 0) return;

                if (_queue.Count + newEvents.Count > MaxQueueSize)
                {
                    PrintError("Statistics queue is full. Current counters were kept; no new data was discarded.");
                    return;
                }

                List<Dictionary<string, object>> oldQueue = _queue;
                List<Dictionary<string, object>> combined = new List<Dictionary<string, object>>(oldQueue);
                combined.AddRange(newEvents);
                _queue = combined;

                if (!SaveQueue())
                {
                    _queue = oldQueue;
                    return;
                }

                foreach (ulong playerId in playerIds) _buffer.Remove(playerId);
                PrintWarning("Statistics snapshot queued: " + newEvents.Count + " batch(es). Pending events: " + _queue.Count + ".");
                ProcessQueue();
            }
            catch (Exception ex)
            {
                PrintError("Statistics flush failed; in-memory counters were retained: " + ex.Message);
            }
            finally
            {
                _flushInProgress = false;
            }
        }

        private Dictionary<string, object> CreateBatchEvent(List<object> players)
        {
            Dictionary<string, object> item = new Dictionary<string, object>();
            item["eventId"] = Guid.NewGuid().ToString("N");
            item["type"] = "stats_batch";
            item["players"] = new List<object>(players);
            return item;
        }

        private void EnqueueEvent(string type, Dictionary<string, object> values)
        {
            if (!IsConfigured())
            {
                PrintWarning("Cannot queue " + type + ": the statistics endpoint or ingestion secret is not configured.");
                return;
            }

            if (_queue.Count >= MaxQueueSize)
            {
                PrintError("Statistics queue is full. Event " + type + " was not queued.");
                return;
            }

            Dictionary<string, object> item = new Dictionary<string, object>();
            item["eventId"] = Guid.NewGuid().ToString("N");
            item["type"] = type;
            foreach (KeyValuePair<string, object> pair in values) item[pair.Key] = pair.Value;

            _queue.Add(item);
            if (!SaveQueue())
            {
                _queue.RemoveAt(_queue.Count - 1);
                return;
            }
            ProcessQueue();
        }

        private void ProcessQueue()
        {
            if (_sending || _queue.Count == 0) return;

            if (!IsConfigured())
            {
                PrintError("Statistics delivery blocked: endpoint/secret configuration is invalid. Pending events: " + _queue.Count + ".");
                return;
            }

            Dictionary<string, object> current = _queue[0];
            string eventId = current.ContainsKey("eventId") ? Convert.ToString(current["eventId"]) : "unknown";
            string eventType = current.ContainsKey("type") ? Convert.ToString(current["type"]) : "unknown";
            string payload;
            try
            {
                payload = JsonConvert.SerializeObject(current);
            }
            catch (Exception ex)
            {
                PrintError("Could not serialize queued statistics event " + eventId + ": " + ex.Message);
                return;
            }

            _sending = true;
            Dictionary<string, string> headers = new Dictionary<string, string>();
            headers["Authorization"] = "Bearer " + _config.Secret;
            headers["Content-Type"] = "application/json";
            headers["Accept"] = "application/json";

            PrintWarning("Sending statistics event " + eventId + " (" + eventType + "). Pending events: " + _queue.Count + ".");

            try
            {
                webrequest.Enqueue(_config.Endpoint, payload, (code, response) =>
                {
                    _sending = false;

                    // Backend responds 202 only after the Firestore transaction is committed.
                    if (code >= 200 && code < 300)
                    {
                        if (_queue.Count > 0 && object.ReferenceEquals(_queue[0], current))
                        {
                            _queue.RemoveAt(0);
                            if (!SaveQueue())
                            {
                                _queue.Insert(0, current);
                                PrintError("Statistics event " + eventId + " was accepted (HTTP " + code + "), but queue persistence failed. It will be retried safely.");
                                return;
                            }
                        }

                        PrintWarning("Statistics event " + eventId + " accepted by backend: HTTP " + code + ". Pending events: " + _queue.Count + ".");
                        ProcessQueue();
                        return;
                    }

                    string detail = string.IsNullOrEmpty(response) ? "no response body" : response;
                    if (detail.Length > 400) detail = detail.Substring(0, 400);
                    PrintError("Statistics delivery failed for event " + eventId + ": HTTP/status " + code + ". Event retained for retry. " + detail);
                }, this, RequestMethod.POST, headers, 20f);
            }
            catch (Exception ex)
            {
                _sending = false;
                PrintError("Could not start statistics HTTP request for event " + eventId + ": " + ex.Message + ". Event retained for retry.");
            }
        }

        private void OnEntityDeath(BaseCombatEntity entity, HitInfo info)
        {
            if (entity == null) return;

            BasePlayer victim = entity as BasePlayer;
            BasePlayer attacker = info == null ? null : info.InitiatorPlayer;

            if (IsValidPlayer(victim))
            {
                Add(victim, "deaths");
                if (info != null && info.damageTypes != null &&
                    info.damageTypes.GetMajorityDamageType() == Rust.DamageType.Suicide)
                {
                    Add(victim, "suicides");
                    return;
                }

                if (!IsValidPlayer(attacker) || attacker.userID == victim.userID) return;
                Add(attacker, "kills");
                Add(attacker, "pvpKills");
                if (info != null && info.isHeadshot) Add(attacker, "headshots");
                if (info != null && info.IsProjectile())
                {
                    PlayerBuffer data = GetBuffer(attacker);
                    if (data != null) data.LongestKill = Math.Max(data.LongestKill, Mathf.Clamp(Mathf.RoundToInt(info.ProjectileDistance), 0, 100000));
                }
                return;
            }

            if (!IsValidPlayer(attacker)) return;

            if (victim != null)
            {
                Add(attacker, "npcKills");
                return;
            }

            string prefab = entity.ShortPrefabName ?? "";
            if (prefab == "bear" || prefab == "polarbear" || prefab == "boar" ||
                prefab == "stag" || prefab == "wolf" || prefab == "wolf2" ||
                prefab == "chicken" || prefab == "horse")
                Add(attacker, "animalKills");
            else if (prefab == "patrolhelicopter")
                Add(attacker, "heliKills");
            else if (prefab == "bradleyapc")
                Add(attacker, "bradleyKills");
            else if (prefab.Contains("barrel") && entity is LootContainer)
                Add(attacker, "barrelsBroken");
        }

        private void OnPlayerWound(BasePlayer player, HitInfo info)
        {
            if (!IsValidPlayer(player) || info == null) return;
            BasePlayer attacker = info.InitiatorPlayer;
            if (!IsValidPlayer(attacker) || attacker.userID == player.userID) return;
            Add(attacker, "wounds");
        }

        private void OnWeaponFired(BaseProjectile projectile, BasePlayer player, ItemModProjectile mod, ProtoBuf.ProjectileShoot shoot)
        {
            if (!IsValidPlayer(player) || shoot == null || shoot.projectiles == null) return;
            Add(player, "bulletsFired", shoot.projectiles.Count);
        }

        private void OnPlayerAttack(BasePlayer attacker, HitInfo info)
        {
            if (!IsValidPlayer(attacker) || info == null || !info.IsProjectile()) return;
            BasePlayer target = info.HitEntity as BasePlayer;
            if (IsValidPlayer(target) && target.userID != attacker.userID) Add(attacker, "bulletsHit");
        }

        private void OnDispenserGather(ResourceDispenser dispenser, BasePlayer player, Item item)
        {
            RecordResource(player, item);
        }

        private void OnDispenserBonus(ResourceDispenser dispenser, BasePlayer player, Item item)
        {
            RecordResource(player, item);
        }

        private void OnCollectiblePickup(CollectibleEntity collectible, BasePlayer player)
        {
            if (collectible == null || collectible.itemList == null || !IsValidPlayer(player)) return;
            foreach (ItemAmount amount in collectible.itemList)
            {
                if (amount != null && amount.itemDef != null)
                    RecordResource(player, amount.itemDef.shortname, Mathf.CeilToInt(amount.amount));
            }
        }

        private void RecordResource(BasePlayer player, Item item)
        {
            if (item == null || item.info == null) return;
            RecordResource(player, item.info.shortname, item.amount);
        }

        private void RecordResource(BasePlayer player, string shortname, int amount)
        {
            if (!IsValidPlayer(player) || amount <= 0) return;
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
            BasePlayer owner = plan.GetOwnerPlayer();
            if (!IsValidPlayer(owner)) return;
            BaseEntity entity = go.ToBaseEntity();
            if (entity == null) return;
            Add(owner, entity is BuildingBlock ? "blocksPlaced" : "deployablesPlaced");
        }

        private void OnStructureUpgrade(BaseCombatEntity entity, BasePlayer player, BuildingGrade.Enum grade)
        {
            if (IsValidPlayer(player)) Add(player, "upgrades");
        }

        private void OnRocketLaunched(BasePlayer player, BaseEntity entity)
        {
            if (IsValidPlayer(player)) Add(player, "rocketsLaunched");
        }

        private void OnExplosiveThrown(BasePlayer player, BaseEntity entity)
        {
            if (!IsValidPlayer(player) || entity == null) return;
            string prefab = entity.ShortPrefabName ?? "";
            if (prefab == "explosive.timed.deployed") Add(player, "c4Thrown");
            else if (prefab == "explosive.satchel.deployed") Add(player, "satchelsThrown");
            else if (prefab == "grenade.beancan.deployed") Add(player, "explosivesThrown");
            else return;
            if (prefab != "grenade.beancan.deployed") Add(player, "explosivesThrown");
        }

        private void OnLootEntity(BasePlayer player, LootContainer container)
        {
            if (!IsValidPlayer(player) || container == null || container.net == null) return;
            string prefab = container.ShortPrefabName ?? "";
            bool airdrop = prefab == "supply_drop";
            if (!airdrop && !prefab.Contains("crate")) return;
            ulong id = container.net.ID.Value;
            if (!_lootedContainers.Add(id)) return;
            Add(player, airdrop ? "airdropsLooted" : "cratesLooted");
        }

        private void OnGrowableGathered(GrowableEntity growable, Item item, BasePlayer player)
        {
            if (IsValidPlayer(player)) Add(player, "plantsHarvested");
        }

        private void OnFishCatch(Item fish, BaseFishingRod rod, BasePlayer player)
        {
            if (IsValidPlayer(player)) Add(player, "fishCaught");
        }

        private void OnItemCraftFinished(ItemCraftTask task, Item item, ItemCrafter crafter)
        {
            if (crafter != null) Add(crafter.owner, "itemsCrafted");
        }

        private void OnVendingTransaction(VendingMachine machine, BasePlayer buyer)
        {
            if (IsValidPlayer(buyer)) Add(buyer, "vendingPurchases");
        }

        [ConsoleCommand("rustylubstats.startwipe")]
        private void StartWipeCommand(ConsoleSystem.Arg arg)
        {
            if (arg == null) return;
            if (arg.Connection != null && arg.Connection.authLevel < 2)
            {
                arg.ReplyWith("Permission denied.");
                return;
            }

            string kind = arg.GetString(0, "map").ToLowerInvariant() == "global" ? "global" : "map";
            StartWipePeriod(kind);
            arg.ReplyWith("Rusty.Lub statistics: " + kind + " wipe event queued.");
        }

        private void OnNewSave(string filename)
        {
            DateTime now = DateTime.UtcNow;
            if ((now - _lastWipeStartUtc).TotalMinutes < 10) return;

            DateTime moscow = now.AddHours(3);
            bool globalWipe = (moscow.DayOfWeek == DayOfWeek.Thursday && moscow.Day <= 7) ||
                (moscow.DayOfWeek == DayOfWeek.Friday && moscow.Day >= 2 && moscow.Day <= 8 && moscow.Hour < 6);
            StartWipePeriod(globalWipe ? "global" : "map");
        }

        private void StartWipePeriod(string kind)
        {
            DateTime now = DateTime.UtcNow;
            if ((now - _lastWipeStartUtc).TotalMinutes < 10) return;

            // Flush previous wipe counters before announcing the next wipe.
            FlushStats();
            _lastWipeStartUtc = now;
            _lootedContainers.Clear();

            Dictionary<string, object> values = new Dictionary<string, object>();
            values["wipeId"] = now.ToString("yyyyMMddHHmmss");
            values["wipeKind"] = kind == "global" ? "global" : "map";
            values["label"] = now.ToString("yyyy-MM-dd HH:mm") + " UTC";
            EnqueueEvent("wipe_start", values);
        }
    }
}